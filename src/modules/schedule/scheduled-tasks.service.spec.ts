import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppEnv } from '../../config/env.js';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type {
  CreateNotificationInput,
  NotificationsService,
} from '../notifications/notifications.service.js';
import type { RequestStatus } from '../../generated/prisma/client.js';
import { ScheduledTasksService } from './scheduled-tasks.service.js';

interface InvitationRow {
  id: string;
  status: 'SENT' | 'EXPIRED';
  expiresAt: Date;
}

interface RequestRow {
  id: string;
  title: string;
  deadline: Date;
  purchaserId: string | null;
  event: { organizerId: string };
  status: RequestStatus;
  deletedAt: Date | null;
}

interface FakeState {
  invitations: InvitationRow[];
  requests: RequestRow[];
  notifications: CreateNotificationInput[];
  tokens: { id: string; expiresAt: Date }[];
  sessions: { id: string; expiresAt: Date }[];
  failNotifications: boolean;
}

function createFakes(state: FakeState): {
  prisma: PrismaService;
  notifications: NotificationsService;
} {
  const prisma = {
    invitation: {
      updateMany: (args: {
        where: { status: string; expiresAt: { lte: Date } };
      }): Promise<{ count: number }> => {
        let count = 0;
        for (const row of state.invitations) {
          if (
            row.status === args.where.status &&
            row.expiresAt.getTime() <= args.where.expiresAt.lte.getTime()
          ) {
            row.status = 'EXPIRED';
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
    },
    purchaseRequest: {
      findMany: (): Promise<RequestRow[]> => {
        const now = Date.now();
        return Promise.resolve(
          state.requests.filter(
            (row) =>
              row.deletedAt === null &&
              row.deadline.getTime() <= now + 24 * 60 * 60 * 1000 &&
              row.status !== 'COMPLETED' &&
              row.status !== 'ARCHIVED' &&
              row.status !== 'CANCELLED',
          ),
        );
      },
    },
    actionToken: {
      deleteMany: (args: { where: { expiresAt: { lt: Date } } }): Promise<{ count: number }> => {
        const before = state.tokens.length;
        state.tokens = state.tokens.filter(
          (token) => token.expiresAt.getTime() >= args.where.expiresAt.lt.getTime(),
        );
        return Promise.resolve({ count: before - state.tokens.length });
      },
    },
    session: {
      deleteMany: (args: { where: { expiresAt: { lt: Date } } }): Promise<{ count: number }> => {
        const before = state.sessions.length;
        state.sessions = state.sessions.filter(
          (session) => session.expiresAt.getTime() >= args.where.expiresAt.lt.getTime(),
        );
        return Promise.resolve({ count: before - state.sessions.length });
      },
    },
  };
  const notifications = {
    createMany: (entries: readonly CreateNotificationInput[]): Promise<void> => {
      if (state.failNotifications) {
        return Promise.reject(new Error('smtp down'));
      }
      for (const entry of entries) {
        const exists = state.notifications.some(
          (existing) => existing.userId === entry.userId && existing.dedupKey === entry.dedupKey,
        );
        if (!exists) {
          state.notifications.push(entry);
        }
      }
      return Promise.resolve();
    },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    notifications: notifications as unknown as NotificationsService,
  };
}

const ORGANIZER_ID = '10000000-0000-4000-8000-000000000001';
const PURCHASER_ID = '10000000-0000-4000-8000-000000000002';
const REQUEST_ID = '20000000-0000-4000-8000-000000000001';

function freshState(): FakeState {
  return {
    invitations: [
      { id: 'inv-1', status: 'SENT', expiresAt: new Date(Date.now() - 60_000) },
      { id: 'inv-2', status: 'SENT', expiresAt: new Date(Date.now() + 3_600_000) },
      { id: 'inv-3', status: 'EXPIRED', expiresAt: new Date(Date.now() - 60_000) },
    ],
    requests: [
      {
        id: REQUEST_ID,
        title: 'Закупка в срок',
        deadline: new Date(Date.now() + 12 * 60 * 60 * 1000),
        purchaserId: PURCHASER_ID,
        event: { organizerId: ORGANIZER_ID },
        status: 'ORDERED',
        deletedAt: null,
      },
      {
        id: '20000000-0000-4000-8000-000000000002',
        title: 'Просроченная закупка',
        deadline: new Date(Date.now() - 2 * 60 * 60 * 1000),
        purchaserId: PURCHASER_ID,
        event: { organizerId: ORGANIZER_ID },
        status: 'IN_DELIVERY',
        deletedAt: null,
      },
      {
        id: '20000000-0000-4000-8000-000000000003',
        title: 'Завершённая закупка',
        deadline: new Date(Date.now() - 2 * 60 * 60 * 1000),
        purchaserId: null,
        event: { organizerId: ORGANIZER_ID },
        status: 'COMPLETED',
        deletedAt: null,
      },
    ],
    notifications: [],
    tokens: [
      { id: 't-1', expiresAt: new Date(Date.now() - 60_000) },
      { id: 't-2', expiresAt: new Date(Date.now() + 60_000) },
    ],
    sessions: [
      { id: 's-1', expiresAt: new Date(Date.now() - 60_000) },
      { id: 's-2', expiresAt: new Date(Date.now() + 60_000) },
    ],
    failNotifications: false,
  };
}

function createService(
  state: FakeState,
  uploadDir = tmpdir(),
): { service: ScheduledTasksService; notifications: NotificationsService } {
  const fakes = createFakes(state);
  const env = { uploadDir, maxUploadBytes: 10 * 1024 * 1024 } as AppEnv;
  return {
    service: new ScheduledTasksService(fakes.prisma, fakes.notifications, env),
    notifications: fakes.notifications,
  };
}

describe('Scheduled tasks (T23)', () => {
  it('expires only SENT invitations whose expiresAt has passed, idempotently', async () => {
    const state = freshState();
    const { service } = createService(state);

    expect(await service.expireInvitations()).toBe(1);
    expect(state.invitations.map((row) => row.status)).toEqual(['EXPIRED', 'SENT', 'EXPIRED']);
    expect(await service.expireInvitations()).toBe(0);
    expect(state.invitations.map((row) => row.status)).toEqual(['EXPIRED', 'SENT', 'EXPIRED']);
  });

  it('creates deadline reminders with dedupKey once for organizer and purchaser, without duplicates on rerun', async () => {
    const state = freshState();
    const { service } = createService(state);

    const created = await service.sendDeadlineReminders();
    expect(created).toBe(4);
    expect(state.notifications).toHaveLength(4);
    const soon = state.notifications.filter((entry) => entry.type === 'request.deadline.soon');
    const overdue = state.notifications.filter(
      (entry) => entry.type === 'request.deadline.overdue',
    );
    expect(soon).toHaveLength(2);
    expect(overdue).toHaveLength(2);
    expect(new Set(soon.map((entry) => entry.dedupKey)).size).toBe(1);
    expect(new Set(overdue.map((entry) => entry.dedupKey)).size).toBe(1);
    expect(soon.map((entry) => entry.userId).sort()).toEqual([ORGANIZER_ID, PURCHASER_ID].sort());
    expect(soon[0]?.dedupKey).toMatch(
      new RegExp(`^request\\.deadline\\.soon:${REQUEST_ID}:\\d{4}-\\d{2}-\\d{2}T`),
    );
    expect(state.notifications.some((entry) => entry.userId === PURCHASER_ID)).toBe(true);

    await service.sendDeadlineReminders();
    expect(state.notifications).toHaveLength(4);
  });

  it('does not create reminders for completed or cancelled requests', async () => {
    const state = freshState();
    state.requests = state.requests.filter((row) => row.id !== REQUEST_ID);
    const { service } = createService(state);

    await service.sendDeadlineReminders();
    const keys = state.notifications.map((entry) => entry.dedupKey);
    expect(keys.every((key) => key.startsWith('request.deadline.overdue:'))).toBe(true);
    expect(state.notifications).toHaveLength(2);
  });

  it('logs reminder errors and returns 0 instead of crashing', async () => {
    const state = freshState();
    state.failNotifications = true;
    const { service } = createService(state);

    await expect(service.sendDeadlineReminders()).resolves.toBe(0);
    expect(state.notifications).toHaveLength(0);
  });

  it('daily cleanup removes expired tokens, sessions and temp files older than 24h', async () => {
    const uploadDir = await mkdtemp(join(tmpdir(), 'chetverochka-schedule-'));
    try {
      const tempDir = join(uploadDir, 'tmp');
      await mkdir(tempDir, { recursive: true });
      const oldFile = join(tempDir, 'old.tmp');
      const freshFile = join(tempDir, 'fresh.tmp');
      await writeFile(oldFile, 'old');
      await writeFile(freshFile, 'fresh');
      const oldTime = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await utimes(oldFile, oldTime, oldTime);
      const keepFile = join(uploadDir, 'keep.bin');
      await writeFile(keepFile, 'keep');

      const state = freshState();
      const { service } = createService(state, uploadDir);

      await service.cleanupExpiredData();

      expect(state.tokens.map((token) => token.id)).toEqual(['t-2']);
      expect(state.sessions.map((session) => session.id)).toEqual(['s-2']);
      await expect(stat(oldFile)).rejects.toThrow();
      expect((await stat(freshFile)).isFile()).toBe(true);
      expect((await stat(keepFile)).isFile()).toBe(true);
    } finally {
      await rm(uploadDir, { recursive: true, force: true });
    }
  });

  it('daily cleanup tolerates a missing temp directory', async () => {
    const state = freshState();
    const { service } = createService(state, join(tmpdir(), 'chetverochka-missing-uploads-dir'));
    await expect(service.cleanupExpiredData()).resolves.toBe(1);
  });
});
