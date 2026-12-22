import type { AppEnv } from '../../config/env.js';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { SessionService, type IssuedSession, type RotatedSession } from './session.service.js';
import { sha256Hex } from './token-hash.js';

interface SessionRow {
  id: string;
  userId: string;
  refreshHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  createdAt: Date;
}

interface SessionWhere {
  id?: string | { not: string };
  userId?: string;
  refreshHash?: string;
  revokedAt?: null;
  expiresAt?: { gt: Date };
}

interface SessionUpdateData {
  refreshHash?: string;
  expiresAt?: Date;
  revokedAt?: Date;
}

function matches(row: SessionRow, where: SessionWhere): boolean {
  if (where.id !== undefined) {
    if (typeof where.id === 'string') {
      if (row.id !== where.id) return false;
    } else if (row.id === where.id.not) {
      return false;
    }
  }
  if (where.userId !== undefined && row.userId !== where.userId) return false;
  if (where.refreshHash !== undefined && row.refreshHash !== where.refreshHash) return false;
  if (where.revokedAt === null && row.revokedAt !== null) return false;
  if (where.expiresAt?.gt !== undefined && row.expiresAt <= where.expiresAt.gt) return false;
  return true;
}

function createFakePrisma(): { prisma: PrismaService; rows: SessionRow[] } {
  const rows: SessionRow[] = [];
  let nextId = 1;
  const db = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
    session: {
      create: (args: {
        data: { userId: string; refreshHash: string; expiresAt: Date };
        select?: { id: true };
      }): Promise<{ id: string }> => {
        const id = `00000000-0000-4000-8000-${String(nextId).padStart(12, '0')}`;
        nextId += 1;
        const row: SessionRow = { id, createdAt: new Date(0), revokedAt: null, ...args.data };
        rows.push(row);
        return Promise.resolve({ id });
      },
      findUnique: (args: {
        where: { refreshHash?: string; id?: string };
      }): Promise<SessionRow | null> => {
        const { refreshHash, id } = args.where;
        const found =
          rows.find(
            (row) =>
              (refreshHash === undefined || row.refreshHash === refreshHash) &&
              (id === undefined || row.id === id),
          ) ?? null;
        return Promise.resolve(found);
      },
      updateMany: (args: {
        where: SessionWhere;
        data: SessionUpdateData;
      }): Promise<{ count: number }> => {
        let count = 0;
        for (const row of rows) {
          if (matches(row, args.where)) {
            if (args.data.refreshHash !== undefined) row.refreshHash = args.data.refreshHash;
            if (args.data.expiresAt !== undefined) row.expiresAt = args.data.expiresAt;
            if (args.data.revokedAt !== undefined) row.revokedAt = args.data.revokedAt;
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
    },
  };
  return { prisma: db as unknown as PrismaService, rows };
}

const ENV: Pick<AppEnv, 'refreshTtlSeconds'> = { refreshTtlSeconds: 604_800 };
const USER_A = '10000000-0000-4000-8000-000000000002';
const USER_B = '10000000-0000-4000-8000-000000000003';
const NOW = new Date('2026-12-22T10:00:00.000Z');
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function at(offsetMs: number): Date {
  return new Date(NOW.getTime() + offsetMs);
}

function requireRotated(value: RotatedSession | null): RotatedSession {
  if (value === null) {
    throw new Error('Expected rotated session');
  }
  return value;
}

describe('SessionService', () => {
  it('creates a 7 day refresh token and stores only its SHA-256 hash', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);
    const created: IssuedSession = await service.create(USER_A, { now: NOW });

    expect(created.refreshToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(created.expiresAt).toEqual(new Date(NOW.getTime() + SEVEN_DAYS_MS));
    expect(fake.rows).toHaveLength(1);
    expect(fake.rows[0]?.id).toBe(created.sessionId);
    expect(fake.rows[0]?.userId).toBe(USER_A);
    expect(fake.rows[0]?.refreshHash).toBe(sha256Hex(created.refreshToken));
    expect(fake.rows[0]?.refreshHash).not.toBe(created.refreshToken);
    expect(fake.rows[0]?.revokedAt).toBeNull();
  });

  it('rotates a refresh token atomically: the new token works, the old one does not', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);
    const created = await service.create(USER_A, { now: NOW });

    const first = requireRotated(await service.rotate(created.refreshToken, { now: at(1000) }));
    expect(first.sessionId).toBe(created.sessionId);
    expect(first.userId).toBe(USER_A);
    expect(first.refreshToken).not.toBe(created.refreshToken);
    expect(first.expiresAt).toEqual(new Date(NOW.getTime() + 1000 + SEVEN_DAYS_MS));
    expect(fake.rows).toHaveLength(1);
    expect(fake.rows[0]?.refreshHash).toBe(sha256Hex(first.refreshToken));

    await expect(service.rotate(created.refreshToken, { now: at(2000) })).resolves.toBeNull();

    const second = requireRotated(await service.rotate(first.refreshToken, { now: at(3000) }));
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect(second.expiresAt).toEqual(new Date(NOW.getTime() + 3000 + SEVEN_DAYS_MS));
    await expect(service.rotate(first.refreshToken, { now: at(4000) })).resolves.toBeNull();
    const third = requireRotated(await service.rotate(second.refreshToken, { now: at(5000) }));
    expect(third.sessionId).toBe(created.sessionId);
  });

  it('lets only one of two concurrent rotations with the same token succeed', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);
    const created = await service.create(USER_A, { now: NOW });

    const results = await Promise.all([
      service.rotate(created.refreshToken, { now: at(1000) }),
      service.rotate(created.refreshToken, { now: at(1000) }),
    ]);
    const winners = results.filter((result): result is RotatedSession => result !== null);
    expect(winners).toHaveLength(1);
    const winner = winners[0];
    if (winner === undefined) {
      throw new Error('Expected a winning rotation');
    }
    expect(fake.rows).toHaveLength(1);
    expect(fake.rows[0]?.refreshHash).toBe(sha256Hex(winner.refreshToken));
    await expect(service.rotate(created.refreshToken, { now: at(2000) })).resolves.toBeNull();
    await expect(service.rotate(winner.refreshToken, { now: at(2000) })).resolves.not.toBeNull();
  });

  it('does not rotate revoked or expired sessions', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);

    const revoked = await service.create(USER_A, { now: NOW });
    await expect(service.revokeByToken(revoked.refreshToken, { now: at(1000) })).resolves.toBe(
      true,
    );
    expect(fake.rows[0]?.revokedAt).toEqual(at(1000));
    await expect(service.revokeByToken(revoked.refreshToken, { now: at(2000) })).resolves.toBe(
      false,
    );
    await expect(service.rotate(revoked.refreshToken, { now: at(3000) })).resolves.toBeNull();
    await expect(service.revokeByToken('', { now: at(3000) })).resolves.toBe(false);

    const expired = await service.create(USER_A, { now: NOW });
    await expect(
      service.rotate(expired.refreshToken, { now: new Date(NOW.getTime() + SEVEN_DAYS_MS) }),
    ).resolves.toBeNull();
    const alive = await service.create(USER_A, { now: NOW });
    await expect(
      service.rotate(alive.refreshToken, { now: at(SEVEN_DAYS_MS - 1) }),
    ).resolves.not.toBeNull();
  });

  it('revokes all user sessions and can keep the current one', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);
    const first = await service.create(USER_A, { now: NOW });
    const second = await service.create(USER_A, { now: NOW });
    const other = await service.create(USER_B, { now: NOW });

    await expect(
      service.revokeAllForUser(USER_A, { now: at(1000), exceptSessionId: first.sessionId }),
    ).resolves.toBe(1);
    await expect(service.rotate(second.refreshToken, { now: at(2000) })).resolves.toBeNull();
    const rotatedFirst = requireRotated(
      await service.rotate(first.refreshToken, { now: at(2000) }),
    );
    const rotatedOther = requireRotated(
      await service.rotate(other.refreshToken, { now: at(2000) }),
    );
    expect(rotatedOther.userId).toBe(USER_B);

    await expect(service.revokeAllForUser(USER_A, { now: at(3000) })).resolves.toBe(1);
    await expect(service.rotate(rotatedFirst.refreshToken, { now: at(4000) })).resolves.toBeNull();
    const otherAfter = requireRotated(
      await service.rotate(rotatedOther.refreshToken, { now: at(4000) }),
    );
    expect(otherAfter.userId).toBe(USER_B);
  });

  it('isActive checks existence, revocation and expiry', async () => {
    const fake = createFakePrisma();
    const service = new SessionService(fake.prisma, ENV);
    const created = await service.create(USER_A, { now: NOW });

    await expect(service.isActive(created.sessionId, at(1000))).resolves.toBe(true);
    await expect(
      service.isActive(created.sessionId, new Date(NOW.getTime() + SEVEN_DAYS_MS)),
    ).resolves.toBe(false);
    await expect(service.isActive('not-a-uuid', at(1000))).resolves.toBe(false);
    await expect(service.isActive('00000000-0000-4000-8000-000000000999', at(1000))).resolves.toBe(
      false,
    );

    const second = await service.create(USER_A, { now: NOW });
    await service.revokeByToken(second.refreshToken, { now: at(500) });
    await expect(service.isActive(second.sessionId, at(1000))).resolves.toBe(false);
  });
});
