import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { NotificationsQueryDto } from './dto/notification.dto.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface NotificationView {
  id: string;
  type: string;
  text: string;
  path: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface NotificationListResult {
  data: NotificationView[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    unreadCount: number;
  };
}

export interface CreateNotificationInput {
  userId: string;
  dedupKey: string;
  type: string;
  text: string;
  path?: string | null;
}

@Injectable()
export class NotificationsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(userId: string, query: NotificationsQueryDto): Promise<NotificationListResult> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    const where: Prisma.NotificationWhereInput = { userId };
    if (query.unread !== undefined) {
      where.readAt = query.unread ? null : { not: null };
    }

    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          type: true,
          text: true,
          path: true,
          readAt: true,
          createdAt: true,
        },
      }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);

    return {
      data: rows,
      meta: {
        page,
        pageSize,
        total,
        totalPages: Math.ceil(total / pageSize),
        unreadCount,
      },
    };
  }

  async markRead(userId: string, notificationId: string): Promise<NotificationView> {
    if (!UUID_PATTERN.test(notificationId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.notification.findFirst({
        where: { id: notificationId, userId },
        select: {
          id: true,
          type: true,
          text: true,
          path: true,
          readAt: true,
          createdAt: true,
        },
      });
      if (existing === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (existing.readAt !== null) {
        return existing;
      }
      return tx.notification.update({
        where: { id: notificationId },
        data: { readAt: new Date() },
        select: {
          id: true,
          type: true,
          text: true,
          path: true,
          readAt: true,
          createdAt: true,
        },
      });
    });
  }

  async markAllRead(userId: string): Promise<number> {
    const result = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    return result.count;
  }

  async createMany(
    entries: readonly CreateNotificationInput[],
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    await db.notification.createMany({
      data: entries.map((entry) => ({
        userId: entry.userId,
        dedupKey: entry.dedupKey,
        type: entry.type,
        text: entry.text,
        path: entry.path ?? null,
      })),
      skipDuplicates: true,
    });
  }
}
