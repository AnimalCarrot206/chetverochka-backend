import { Injectable, Logger } from '@nestjs/common';
import type { AccountStatus, Prisma, Role } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { MailerService } from '../../infrastructure/mail/mailer.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { SessionService } from '../auth/session.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ADMIN_USER_SELECT, toAdminUserView, type AdminUserView } from './admin-user-view.js';
import type {
  AdminUserSortField,
  AdminUsersQueryDto,
  ReasonVersionDto,
  SortDirection,
  VersionDto,
} from './dto/admin.dto.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface LockedUserRow {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  version: number;
}

interface UserListResult {
  data: AdminUserView[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

function userOrderBy(
  sort: AdminUserSortField,
  direction: SortDirection,
): Prisma.UserOrderByWithRelationInput[] {
  const primary: Prisma.UserOrderByWithRelationInput =
    sort === 'email'
      ? { email: direction }
      : sort === 'fullName'
        ? { fullName: direction }
        : sort === 'role'
          ? { role: direction }
          : sort === 'status'
            ? { status: direction }
            : { createdAt: direction };
  return [primary, { id: 'desc' }];
}

@Injectable()
export class AdminUsersService {
  private readonly logger = new Logger(AdminUsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
    private readonly mailer: MailerService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(query: AdminUsersQueryDto): Promise<UserListResult> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const sort = query.sort ?? 'createdAt';
    const direction = query.direction ?? 'desc';

    const where: Prisma.UserWhereInput = { deletedAt: null };
    if (query.role !== undefined) {
      where.role = query.role;
    }
    if (query.status !== undefined) {
      where.status = query.status;
    }
    const q = query.q?.trim();
    if (q !== undefined && q !== '') {
      where.OR = [
        { email: { contains: q, mode: 'insensitive' } },
        { fullName: { contains: q, mode: 'insensitive' } },
      ];
    }

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: userOrderBy(sort, direction),
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: ADMIN_USER_SELECT,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: users.map(toAdminUserView),
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
      },
    };
  }

  async getById(id: string): Promise<AdminUserView> {
    if (!UUID_PATTERN.test(id)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null },
      select: ADMIN_USER_SELECT,
    });
    if (user === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return toAdminUserView(user);
  }

  async approve(
    id: string,
    dto: VersionDto,
    actorId: string,
    traceId: string,
  ): Promise<AdminUserView> {
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockUser(tx, id);
      this.assertStatus(locked.status, 'PENDING');
      this.assertVersion(locked.version, dto.version);

      const user = await tx.user.update({
        where: { id: locked.id },
        data: { status: 'ACTIVE', version: { increment: 1 } },
        select: ADMIN_USER_SELECT,
      });
      await this.audit.write(
        {
          actorId,
          entity: 'User',
          entityId: locked.id,
          action: 'user.approved',
          changes: {
            status: { from: locked.status, to: 'ACTIVE' },
            role: locked.role,
            version: { from: locked.version, to: user.version },
          },
          traceId,
        },
        tx,
      );
      await this.notifications.createMany(
        [
          {
            userId: locked.id,
            dedupKey: `user.approved:${locked.id}:${user.version}`,
            type: 'registration.approved',
            text: 'Регистрация одобрена. Теперь вам доступны разделы системы.',
            path: '/',
          },
        ],
        tx,
      );
      return { user, email: locked.email, fullName: locked.fullName };
    });

    await this.deliverSafely(() =>
      this.mailer.sendRegistrationApprovedEmail({
        to: outcome.email,
        fullName: outcome.fullName,
      }),
    );
    return toAdminUserView(outcome.user);
  }

  async reject(
    id: string,
    dto: ReasonVersionDto,
    actorId: string,
    traceId: string,
  ): Promise<AdminUserView> {
    const reason = dto.reason.trim();
    const outcome = await this.prisma.$transaction(async (tx) => {
      const locked = await this.lockUser(tx, id);
      this.assertStatus(locked.status, 'PENDING');
      this.assertVersion(locked.version, dto.version);

      const user = await tx.user.update({
        where: { id: locked.id },
        data: { status: 'REJECTED', version: { increment: 1 } },
        select: ADMIN_USER_SELECT,
      });
      await this.audit.write(
        {
          actorId,
          entity: 'User',
          entityId: locked.id,
          action: 'user.rejected',
          changes: {
            status: { from: locked.status, to: 'REJECTED' },
            role: locked.role,
            reason,
            version: { from: locked.version, to: user.version },
          },
          traceId,
        },
        tx,
      );
      await this.notifications.createMany(
        [
          {
            userId: locked.id,
            dedupKey: `user.rejected:${locked.id}:${user.version}`,
            type: 'registration.rejected',
            text: `Регистрация отклонена. Причина: ${reason}`,
            path: null,
          },
        ],
        tx,
      );
      return { user, email: locked.email, fullName: locked.fullName };
    });

    await this.deliverSafely(() =>
      this.mailer.sendRegistrationRejectedEmail({
        to: outcome.email,
        fullName: outcome.fullName,
        reason,
      }),
    );
    return toAdminUserView(outcome.user);
  }

  async block(
    id: string,
    dto: ReasonVersionDto,
    actorId: string,
    traceId: string,
  ): Promise<AdminUserView> {
    const reason = dto.reason.trim();
    const outcome = await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "User"
        WHERE role = 'ADMIN' AND status = 'ACTIVE' AND "deletedAt" IS NULL
        ORDER BY id
        FOR UPDATE
      `;
      const locked = await this.lockUser(tx, id);
      this.assertStatus(locked.status, 'ACTIVE');
      this.assertVersion(locked.version, dto.version);

      if (locked.role === 'ADMIN') {
        const activeAdmins = await tx.user.count({
          where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
        });
        if (activeAdmins <= 1) {
          throw new ApiError(409, 'INVALID_STATE');
        }
      }

      const now = new Date();
      const user = await tx.user.update({
        where: { id: locked.id },
        data: { status: 'BLOCKED', version: { increment: 1 } },
        select: ADMIN_USER_SELECT,
      });
      const sessionsRevoked = await this.sessions.revokeAllForUser(locked.id, { tx, now });
      await this.audit.write(
        {
          actorId,
          entity: 'User',
          entityId: locked.id,
          action: 'user.blocked',
          changes: {
            status: { from: locked.status, to: 'BLOCKED' },
            role: locked.role,
            reason,
            sessionsRevoked,
            version: { from: locked.version, to: user.version },
          },
          traceId,
        },
        tx,
      );
      return { user, email: locked.email, fullName: locked.fullName };
    });

    await this.deliverSafely(() =>
      this.mailer.sendAccountBlockedEmail({
        to: outcome.email,
        fullName: outcome.fullName,
        reason,
      }),
    );
    return toAdminUserView(outcome.user);
  }

  async unblock(
    id: string,
    dto: VersionDto,
    actorId: string,
    traceId: string,
  ): Promise<AdminUserView> {
    return this.prisma.$transaction(async (tx) => {
      const locked = await this.lockUser(tx, id);
      this.assertStatus(locked.status, 'BLOCKED');
      this.assertVersion(locked.version, dto.version);

      const user = await tx.user.update({
        where: { id: locked.id },
        data: { status: 'ACTIVE', version: { increment: 1 } },
        select: ADMIN_USER_SELECT,
      });
      await this.audit.write(
        {
          actorId,
          entity: 'User',
          entityId: locked.id,
          action: 'user.unblocked',
          changes: {
            status: { from: locked.status, to: 'ACTIVE' },
            role: locked.role,
            version: { from: locked.version, to: user.version },
          },
          traceId,
        },
        tx,
      );
      return toAdminUserView(user);
    });
  }

  private async lockUser(tx: Prisma.TransactionClient, id: string): Promise<LockedUserRow> {
    if (!UUID_PATTERN.test(id)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const rows = await tx.$queryRaw<LockedUserRow[]>`
      SELECT id, email, "fullName", role, status, version
      FROM "User"
      WHERE id = ${id}::uuid AND "deletedAt" IS NULL
      FOR UPDATE
    `;
    const row = rows[0];
    if (row === undefined) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return row;
  }

  private assertStatus(actual: AccountStatus, expected: AccountStatus): void {
    if (actual !== expected) {
      throw new ApiError(409, 'INVALID_STATE');
    }
  }

  private assertVersion(actual: number, expected: number): void {
    if (actual !== expected) {
      throw new ApiError(409, 'VERSION_CONFLICT');
    }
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
