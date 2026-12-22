import { Injectable } from '@nestjs/common';
import { ApiError } from '../../common/errors/api-error.js';
import type {
  AccountStatus,
  Prisma,
  Role,
} from '../../generated/prisma/client.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { PasswordHasher } from '../auth/password-hasher.js';
import { SessionService } from '../auth/session.service.js';
import type { ChangePasswordDto, UpdateProfileDto } from './dto/user.dto.js';

const USER_SELECT = {
  id: true,
  email: true,
  fullName: true,
  phone: true,
  role: true,
  status: true,
  verifiedAt: true,
  createdAt: true,
  version: true,
  supplier: {
    select: { id: true, name: true, pickupAddress: true, version: true },
  },
} satisfies Prisma.UserSelect;

interface UserSupplierSource {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

interface UserSource {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: UserSupplierSource | null;
}

export interface UserSupplierView {
  id: string;
  name: string;
  pickupAddress: string;
  version: number;
}

export interface UserView {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: Role;
  status: AccountStatus;
  verifiedAt: Date | null;
  createdAt: Date;
  version: number;
  supplier: UserSupplierView | null;
}

function toUserView(user: UserSource): UserView {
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

function invalidCurrentPassword(): ApiError {
  return new ApiError(400, 'VALIDATION_ERROR', 'Не удалось изменить пароль');
}

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly passwordHasher: PasswordHasher,
    private readonly sessions: SessionService,
  ) {}

  async getMe(userId: string): Promise<UserView> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: USER_SELECT,
    });
    if (user === null) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }
    return toUserView(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto, traceId: string): Promise<UserView> {
    const data: Prisma.UserUpdateInput = { version: { increment: 1 } };
    const auditChanges: { fullName?: string; phone?: string | null } = {};
    let hasChanges = false;

    if (dto.fullName !== undefined) {
      data.fullName = dto.fullName;
      auditChanges.fullName = dto.fullName;
      hasChanges = true;
    }
    if (dto.phone !== undefined) {
      data.phone = dto.phone;
      auditChanges.phone = dto.phone;
      hasChanges = true;
    }

    if (!hasChanges) {
      throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: {
          fields: [{ field: 'body', reason: 'Укажите хотя бы одно поле для изменения' }],
        },
      });
    }

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: { id: userId, version: dto.version, deletedAt: null },
        data,
      });
      if (updated.count !== 1) {
        const existing = await tx.user.findUnique({
          where: { id: userId },
          select: { deletedAt: true },
        });
        if (existing?.deletedAt === null) {
          throw new ApiError(409, 'VERSION_CONFLICT');
        }
        throw new ApiError(401, 'SESSION_EXPIRED');
      }

      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: USER_SELECT,
      });
      await this.audit.write(
        {
          actorId: userId,
          entity: 'User',
          entityId: userId,
          action: 'profile.updated',
          changes: auditChanges,
          traceId,
        },
        tx,
      );
      return toUserView(user);
    });
  }

  async changePassword(
    userId: string,
    currentSessionId: string,
    dto: ChangePasswordDto,
    traceId: string,
  ): Promise<void> {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { id: true, passwordHash: true },
    });
    if (user === null) {
      throw new ApiError(401, 'SESSION_EXPIRED');
    }

    const currentValid = await this.passwordHasher.verify(user.passwordHash, dto.currentPassword);
    if (!currentValid) {
      throw invalidCurrentPassword();
    }

    const passwordHash = await this.passwordHasher.hash(dto.newPassword, 'newPassword');
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { passwordHash },
      });
      const sessionsRevoked = await this.sessions.revokeAllForUser(userId, {
        tx,
        exceptSessionId: currentSessionId,
      });
      await this.audit.write(
        {
          actorId: userId,
          entity: 'User',
          entityId: userId,
          action: 'password.changed',
          changes: { sessionsRevoked },
          traceId,
        },
        tx,
      );
    });
  }
}
