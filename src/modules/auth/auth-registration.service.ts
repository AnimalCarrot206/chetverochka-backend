import { randomUUID } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import type { AuditChanges } from '../../infrastructure/audit/audit.service.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { MailerService } from '../../infrastructure/mail/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ApiError } from '../../common/errors/api-error.js';
import { ActionTokenService } from './action-token.service.js';
import { normalizeEmail } from './email.js';
import { PasswordHasher } from './password-hasher.js';
import { isRegistrationRole, type RegistrationRole } from './registration-role.js';

export interface RegisterInput {
  email: string;
  password: string;
  fullName: string;
  phone?: string;
  role: string;
  supplierName?: string;
  pickupAddress?: string;
}

export interface RegisterResult {
  id: string;
  status: 'UNVERIFIED';
}

export interface VerifyResult {
  status: 'ACTIVE' | 'PENDING';
}

interface RegisteredUser {
  fullName: string;
  email: string;
  passwordHash: string;
  phone: string | null;
  role: RegistrationRole;
  status: 'UNVERIFIED';
  supplierName: string | null;
  pickupAddress: string | null;
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

@Injectable()
export class AuthRegistrationService {
  private readonly logger = new Logger(AuthRegistrationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly actionTokens: ActionTokenService,
    private readonly mailer: MailerService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async register(input: RegisterInput, traceId: string = randomUUID()): Promise<RegisterResult> {
    const role = input.role;
    if (!isRegistrationRole(role)) {
      throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: { fields: [{ field: 'role', reason: 'Недопустимая роль' }] },
      });
    }

    const supplierName = input.supplierName?.trim() ?? '';
    const pickupAddress = input.pickupAddress?.trim() ?? '';
    if (role === 'SUPPLIER') {
      const fields: { field: string; reason: string }[] = [];
      if (supplierName === '') {
        fields.push({ field: 'supplierName', reason: 'Укажите название поставщика' });
      }
      if (pickupAddress === '') {
        fields.push({ field: 'pickupAddress', reason: 'Укажите адрес самовывоза' });
      }
      if (fields.length > 0) {
        throw new ApiError(400, 'VALIDATION_ERROR', undefined, { details: { fields } });
      }
    }

    const email = normalizeEmail(input.email);
    const existing = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (existing !== null) {
      throw new ApiError(409, 'EMAIL_TAKEN');
    }

    const passwordHash = await this.passwordHasher.hash(input.password, 'password');
    const fullName = input.fullName.trim();
    const phone = input.phone?.trim() ?? '';
    const userData: RegisteredUser = {
      fullName,
      email,
      passwordHash,
      phone: phone === '' ? null : phone,
      role,
      status: 'UNVERIFIED',
      supplierName: role === 'SUPPLIER' ? supplierName : null,
      pickupAddress: role === 'SUPPLIER' ? pickupAddress : null,
    };

    let created: {
      user: { id: string; status: 'UNVERIFIED' };
      token: string;
    };
    try {
      created = await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: userData.email,
            passwordHash: userData.passwordHash,
            fullName: userData.fullName,
            phone: userData.phone,
            role: userData.role,
            status: userData.status,
          },
          select: { id: true, status: true },
        });
        if (userData.role === 'SUPPLIER') {
          await tx.supplier.create({
            data: {
              userId: user.id,
              name: userData.supplierName ?? '',
              pickupAddress: userData.pickupAddress ?? '',
            },
          });
        }
        const issued = await this.actionTokens.issue(user.id, 'VERIFY', { tx });
        await this.audit.write(
          {
            actorId: user.id,
            entity: 'User',
            entityId: user.id,
            action: 'registered',
            changes: { role: userData.role, status: userData.status },
            traceId,
          },
          tx,
        );
        return {
          user: { id: user.id, status: 'UNVERIFIED' as const },
          token: issued.token,
        };
      });
    } catch (error: unknown) {
      if (isUniqueConstraintError(error)) {
        throw new ApiError(409, 'EMAIL_TAKEN');
      }
      throw error;
    }

    await this.deliverSafely(() =>
      this.mailer.sendVerificationEmail({
        to: email,
        fullName,
        token: created.token,
      }),
    );

    return { id: created.user.id, status: created.user.status };
  }

  async verify(rawToken: string, traceId: string = randomUUID()): Promise<VerifyResult> {
    if (rawToken.trim() === '') {
      throw new ApiError(400, 'VALIDATION_ERROR');
    }
    const now = new Date();

    const outcome = await this.prisma.$transaction(async (tx) => {
      const consumed = await this.actionTokens.consume(rawToken, 'VERIFY', { tx, now });
      if (consumed === null) {
        throw new ApiError(400, 'VALIDATION_ERROR');
      }

      const user = await tx.user.findUnique({
        where: { id: consumed.userId },
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          status: true,
          deletedAt: true,
          version: true,
        },
      });
      if (user?.status !== 'UNVERIFIED' || user.deletedAt !== null) {
        throw new ApiError(400, 'VALIDATION_ERROR');
      }

      const nextStatus: 'ACTIVE' | 'PENDING' = user.role === 'ORGANIZER' ? 'ACTIVE' : 'PENDING';
      const updated = await tx.user.update({
        where: { id: user.id },
        data: {
          status: nextStatus,
          verifiedAt: now,
          version: { increment: 1 },
        },
        select: { version: true },
      });

      const admins =
        nextStatus === 'PENDING'
          ? await tx.user.findMany({
              where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
              select: { id: true, email: true, fullName: true },
            })
          : [];

      await this.notifications.createMany(
        admins.map((admin) => ({
          userId: admin.id,
          dedupKey: `user.pending:${user.id}:${updated.version}`,
          type: 'user.pending',
          text: `Пользователь ${user.fullName} (${user.email}) подтвердил почту и ожидает одобрения.`,
          path: '/admin/users',
        })),
        tx,
      );

      const changes: AuditChanges = {
        status: { from: user.status, to: nextStatus },
        role: user.role,
        version: { from: user.version, to: updated.version },
        ...(admins.length > 0 ? { adminNotification: { recipients: admins.length } } : {}),
      };
      await this.audit.write(
        {
          actorId: user.id,
          entity: 'User',
          entityId: user.id,
          action: 'email.verified',
          changes,
          traceId,
        },
        tx,
      );

      return { user, status: nextStatus, admins };
    });

    if (outcome.status === 'PENDING' && outcome.admins.length > 0) {
      await Promise.all(
        outcome.admins.map((admin) =>
          this.deliverSafely(() =>
            this.mailer.sendAdminPrivilegedVerifiedEmail({
              to: admin.email,
              adminFullName: admin.fullName,
              applicantFullName: outcome.user.fullName,
              applicantEmail: outcome.user.email,
              applicantRole: outcome.user.role,
            }),
          ),
        ),
      );
    }

    return { status: outcome.status };
  }

  async resend(rawEmail: string): Promise<void> {
    const email = normalizeEmail(rawEmail);
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, fullName: true, status: true, deletedAt: true },
    });
    if (user?.status !== 'UNVERIFIED' || user.deletedAt !== null) {
      return;
    }

    const issued = await this.actionTokens.issue(user.id, 'VERIFY');
    await this.deliverSafely(() =>
      this.mailer.sendVerificationEmail({
        to: user.email,
        fullName: user.fullName,
        token: issued.token,
      }),
    );
  }

  private async deliverSafely(send: () => Promise<boolean>): Promise<boolean> {
    try {
      return await send();
    } catch {
      this.logger.warn('Не удалось отправить письмо');
      return false;
    }
  }
}
