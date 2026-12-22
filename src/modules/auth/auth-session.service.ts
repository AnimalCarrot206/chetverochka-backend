import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import type { AccountStatus, Role } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { accountStatusError } from './account-status.js';
import type { DbClient } from './db-client.js';
import { normalizeEmail } from './email.js';
import { PasswordHasher } from './password-hasher.js';
import { SessionService, type RotatedSession } from './session.service.js';

/** Валидный Argon2id-хеш для выравнивания стоимости входа с несуществующим email. */
const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$tE66842db6MonVsYW6mFRA$Y/opec5kWIgWS66SOpMzR2vcbgFlasoOE1Gp7JpMv1k';

export interface LoginInput {
  email: string;
  password: string;
}

export interface AuthSupplierView {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

export interface AuthUserView {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: AuthSupplierView | null;
}

export interface AuthResponsePayload {
  accessToken: string;
  expiresIn: number;
  user: AuthUserView;
}

export interface SessionAuthResult {
  response: AuthResponsePayload;
  refreshToken: string;
}

interface AuthUserSource {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: AuthSupplierView | null;
}

type RefreshOutcome =
  | { kind: 'invalid' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ok'; rotated: RotatedSession; user: AuthUserSource };

function invalidCredentials(): ApiError {
  return new ApiError(401, 'UNAUTHENTICATED', 'Неверный email или пароль');
}

function toAuthUser(user: AuthUserSource): AuthUserView {
  return {
    id: user.id,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    status: user.status,
    verifiedAt: user.verifiedAt,
    createdAt: user.createdAt,
    version: user.version,
    supplier:
      user.supplier === null
        ? null
        : {
            id: user.supplier.id,
            name: user.supplier.name,
            pickupAddress: user.supplier.pickupAddress,
            version: user.supplier.version,
          },
  };
}

@Injectable()
export class AuthSessionService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Pick<AppEnv, 'accessTtlSeconds'>,
    private readonly passwordHasher: PasswordHasher,
    private readonly sessions: SessionService,
    private readonly jwtService: JwtService,
    private readonly audit: AuditService,
  ) {}

  async login(input: LoginInput, traceId: string = randomUUID()): Promise<SessionAuthResult> {
    const email = normalizeEmail(input.email);
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        fullName: true,
        phone: true,
        role: true,
        status: true,
        verifiedAt: true,
        createdAt: true,
        version: true,
        deletedAt: true,
        passwordHash: true,
        supplier: {
          select: { id: true, name: true, pickupAddress: true, version: true },
        },
      },
    });

    if (user === null) {
      await this.passwordHasher.verify(DUMMY_PASSWORD_HASH, input.password);
      throw invalidCredentials();
    }
    const passwordValid = await this.passwordHasher.verify(user.passwordHash, input.password);
    if (user.deletedAt !== null || !passwordValid) {
      throw invalidCredentials();
    }

    const statusError = accountStatusError(user.status);
    if (statusError !== null) {
      throw statusError;
    }

    const session = await this.prisma.$transaction(async (tx) => {
      const created = await this.sessions.create(user.id, { tx });
      await this.audit.write(
        {
          actorId: user.id,
          entity: 'User',
          entityId: user.id,
          action: 'login',
          changes: { role: user.role, status: user.status },
          traceId,
        },
        tx,
      );
      return created;
    });

    const accessToken = await this.signAccessToken(user.id, session.sessionId, user.role);
    return {
      response: {
        accessToken,
        expiresIn: this.env.accessTtlSeconds,
        user: toAuthUser(user),
      },
      refreshToken: session.refreshToken,
    };
  }

  async refresh(rawToken: string | null): Promise<SessionAuthResult> {
    if (rawToken === null || rawToken.trim() === '') {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }

    const now = new Date();
    const outcome = await this.prisma.$transaction<RefreshOutcome>(async (tx) => {
      const rotated = await this.sessions.rotate(rawToken, { tx, now });
      if (rotated === null) {
        return { kind: 'invalid' };
      }

      const user = await tx.user.findUnique({
        where: { id: rotated.userId },
        select: {
          id: true,
          email: true,
          fullName: true,
          phone: true,
          role: true,
          status: true,
          verifiedAt: true,
          createdAt: true,
          version: true,
          deletedAt: true,
          supplier: {
            select: { id: true, name: true, pickupAddress: true, version: true },
          },
        },
      });
      if (user === null) {
        await this.revokeSession(tx, rotated.sessionId, now);
        return { kind: 'error', error: new ApiError(401, 'SESSION_EXPIRED') };
      }
      if (user.deletedAt !== null) {
        await this.revokeSession(tx, rotated.sessionId, now);
        return { kind: 'error', error: new ApiError(401, 'SESSION_EXPIRED') };
      }

      const statusError = accountStatusError(user.status);
      if (statusError !== null) {
        await this.revokeSession(tx, rotated.sessionId, now);
        return { kind: 'error', error: statusError };
      }

      return { kind: 'ok', rotated, user };
    });

    if (outcome.kind === 'invalid') {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    if (outcome.kind === 'error') {
      throw outcome.error;
    }

    const accessToken = await this.signAccessToken(
      outcome.user.id,
      outcome.rotated.sessionId,
      outcome.user.role,
    );
    return {
      response: {
        accessToken,
        expiresIn: this.env.accessTtlSeconds,
        user: toAuthUser(outcome.user),
      },
      refreshToken: outcome.rotated.refreshToken,
    };
  }

  async logout(rawToken: string | null): Promise<void> {
    if (rawToken === null || rawToken.trim() === '') {
      return;
    }
    await this.sessions.revokeByToken(rawToken);
  }

  private signAccessToken(userId: string, sessionId: string, role: Role): Promise<string> {
    return this.jwtService.signAsync({ sub: userId, sid: sessionId, role });
  }

  private async revokeSession(tx: DbClient, sessionId: string, now: Date): Promise<void> {
    await tx.session.updateMany({
      where: { id: sessionId, revokedAt: null },
      data: { revokedAt: now },
    });
  }
}
