import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { RequestStatus } from '../../generated/prisma/client.js';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  NotificationsService,
  type CreateNotificationInput,
} from '../notifications/notifications.service.js';

const OPEN_REQUEST_STATUSES: readonly RequestStatus[] = [
  'NEW',
  'COLLECTING',
  'REVIEW',
  'REWORK',
  'APPROVED',
  'ORDERED',
  'IN_DELIVERY',
  'PARTIAL',
];
const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;
const TEMP_FILE_TTL_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class ScheduledTasksService {
  private readonly logger = new Logger(ScheduledTasksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    @Inject(APP_ENV) private readonly env: AppEnv,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE, { name: 'expire-invitations' })
  async expireInvitations(): Promise<number> {
    try {
      const result = await this.prisma.invitation.updateMany({
        where: { status: 'SENT', expiresAt: { lte: new Date() } },
        data: { status: 'EXPIRED' },
      });
      return result.count;
    } catch (error) {
      this.logger.error({ err: error }, 'Не удалось перевести просроченные приглашения в EXPIRED');
      return 0;
    }
  }

  @Cron(CronExpression.EVERY_HOUR, { name: 'deadline-reminders' })
  async sendDeadlineReminders(): Promise<number> {
    try {
      const now = new Date();
      const soon = new Date(now.getTime() + REMINDER_WINDOW_MS);
      const requests = await this.prisma.purchaseRequest.findMany({
        where: {
          deletedAt: null,
          status: { in: [...OPEN_REQUEST_STATUSES] },
          deadline: { lte: soon },
          event: { deletedAt: null },
        },
        select: {
          id: true,
          title: true,
          deadline: true,
          purchaserId: true,
          event: { select: { organizerId: true } },
        },
      });
      const entries: CreateNotificationInput[] = [];
      for (const request of requests) {
        const overdue = request.deadline.getTime() < now.getTime();
        const suffix = overdue ? 'overdue' : 'soon';
        const deadlineIso = request.deadline.toISOString();
        const dedupKey = `request.deadline.${suffix}:${request.id}:${deadlineIso}`;
        const text = overdue
          ? `Просрочен срок поставки по заявке «${request.title}» (${deadlineIso})`
          : `Срок поставки по заявке «${request.title}» наступает ${deadlineIso}`;
        const recipients = new Set<string>([request.event.organizerId]);
        if (request.purchaserId !== null) {
          recipients.add(request.purchaserId);
        }
        for (const userId of recipients) {
          entries.push({
            userId,
            dedupKey,
            type: `request.deadline.${suffix}`,
            text,
            path: `/requests/${request.id}`,
          });
        }
      }
      await this.notifications.createMany(entries);
      return entries.length;
    } catch (error) {
      this.logger.error({ err: error }, 'Не удалось отправить напоминания о сроках');
      return 0;
    }
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'daily-cleanup' })
  async cleanupExpiredData(): Promise<number> {
    try {
      const now = new Date();
      const tokens = await this.prisma.actionToken.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      await this.prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });
      await this.removeOldTempFiles(now);
      return tokens.count;
    } catch (error) {
      this.logger.error({ err: error }, 'Не удалось выполнить ежедневную очистку');
      return 0;
    }
  }

  private async removeOldTempFiles(now: Date): Promise<void> {
    const tempDir = join(this.env.uploadDir, 'tmp');
    let entries;
    try {
      entries = await readdir(tempDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(tempDir, entry.name);
      try {
        const info = await stat(path);
        if (now.getTime() - info.mtimeMs > TEMP_FILE_TTL_MS) {
          await rm(path, { recursive: true, force: true });
        }
      } catch {
        // файл могли удалить параллельно — игнорируем
      }
    }
  }
}
