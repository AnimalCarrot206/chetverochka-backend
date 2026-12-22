import type { TokenPurpose } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import {
  ActionTokenService,
  RESET_TOKEN_TTL_MS,
  VERIFY_TOKEN_TTL_MS,
} from './action-token.service.js';
import { sha256Hex } from './token-hash.js';

interface ActionTokenRow {
  id: string;
  userId: string;
  purpose: TokenPurpose;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

interface ActionTokenWhere {
  id?: string;
  userId?: string;
  purpose?: TokenPurpose;
  usedAt?: null;
  expiresAt?: { gt: Date };
}

function matches(row: ActionTokenRow, where: ActionTokenWhere): boolean {
  if (where.id !== undefined && row.id !== where.id) return false;
  if (where.userId !== undefined && row.userId !== where.userId) return false;
  if (where.purpose !== undefined && row.purpose !== where.purpose) return false;
  if (where.usedAt === null && row.usedAt !== null) return false;
  if (where.expiresAt?.gt !== undefined && row.expiresAt <= where.expiresAt.gt) return false;
  return true;
}

function createFakePrisma(): { prisma: PrismaService; rows: ActionTokenRow[] } {
  const rows: ActionTokenRow[] = [];
  let nextId = 1;
  const db = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => fn(db),
    actionToken: {
      updateMany: (args: {
        where: ActionTokenWhere;
        data: { usedAt: Date | null };
      }): Promise<{ count: number }> => {
        let count = 0;
        for (const row of rows) {
          if (matches(row, args.where)) {
            row.usedAt = args.data.usedAt;
            count += 1;
          }
        }
        return Promise.resolve({ count });
      },
      findUnique: (args: { where: { tokenHash: string } }): Promise<ActionTokenRow | null> => {
        return Promise.resolve(rows.find((row) => row.tokenHash === args.where.tokenHash) ?? null);
      },
      create: (args: {
        data: { userId: string; purpose: TokenPurpose; tokenHash: string; expiresAt: Date };
      }): Promise<{ id: string }> => {
        const row: ActionTokenRow = { id: `token-${nextId}`, usedAt: null, ...args.data };
        nextId += 1;
        rows.push(row);
        return Promise.resolve({ id: row.id });
      },
    },
  };
  return { prisma: db as unknown as PrismaService, rows };
}

describe('ActionTokenService', () => {
  const USER_ID = '10000000-0000-4000-8000-000000000004';
  const OTHER_USER_ID = '10000000-0000-4000-8000-000000000005';
  const NOW = new Date('2026-12-22T10:00:00.000Z');
  const VERIFY_TTL = 24 * 60 * 60 * 1000;
  const RESET_TTL = 30 * 60 * 1000;

  function at(offsetMs: number): Date {
    return new Date(NOW.getTime() + offsetMs);
  }

  it('issues a 32-byte token and stores only its SHA-256 hash', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const issued = await service.issue(USER_ID, 'VERIFY', { now: NOW });

    expect(issued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(issued.expiresAt).toEqual(new Date(NOW.getTime() + VERIFY_TTL));
    expect(fake.rows).toHaveLength(1);
    expect(fake.rows[0]?.tokenHash).toBe(sha256Hex(issued.token));
    expect(fake.rows[0]?.tokenHash).not.toBe(issued.token);
    expect(fake.rows[0]?.purpose).toBe('VERIFY');
    expect(fake.rows[0]?.usedAt).toBeNull();
    expect(issued.id).toBe(fake.rows[0]?.id);
  });

  it('uses a 24 hour TTL for VERIFY and a 30 minute TTL for RESET', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const verify = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const reset = await service.issue(USER_ID, 'RESET', { now: NOW });

    expect(VERIFY_TOKEN_TTL_MS).toBe(86_400_000);
    expect(RESET_TOKEN_TTL_MS).toBe(1_800_000);
    expect(verify.expiresAt.getTime() - NOW.getTime()).toBe(VERIFY_TTL);
    expect(reset.expiresAt.getTime() - NOW.getTime()).toBe(RESET_TTL);
  });

  it('consumes a token exactly once', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const issued = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const consumedAt = at(1000);

    await expect(service.consume(issued.token, 'VERIFY', { now: consumedAt })).resolves.toEqual({
      userId: USER_ID,
    });
    expect(fake.rows[0]?.usedAt).toEqual(consumedAt);
    await expect(service.consume(issued.token, 'VERIFY', { now: at(2000) })).resolves.toBeNull();
  });

  it('allows only one of two concurrent consume calls', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const issued = await service.issue(USER_ID, 'VERIFY', { now: NOW });

    const results = await Promise.all([
      service.consume(issued.token, 'VERIFY', { now: at(1000) }),
      service.consume(issued.token, 'VERIFY', { now: at(1000) }),
    ]);
    const winners = results.filter((result) => result !== null);
    expect(winners).toEqual([{ userId: USER_ID }]);
  });

  it('rejects a VERIFY token after 24 hours and a RESET token after 30 minutes', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);

    const verify = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const reset = await service.issue(USER_ID, 'RESET', { now: NOW });
    await expect(
      service.consume(verify.token, 'VERIFY', { now: at(VERIFY_TTL - 1) }),
    ).resolves.toEqual({ userId: USER_ID });
    await expect(
      service.consume(reset.token, 'RESET', { now: at(RESET_TTL - 1) }),
    ).resolves.toEqual({ userId: USER_ID });

    const expiredVerify = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const expiredReset = await service.issue(USER_ID, 'RESET', { now: NOW });
    await expect(
      service.consume(expiredVerify.token, 'VERIFY', { now: at(VERIFY_TTL) }),
    ).resolves.toBeNull();
    await expect(
      service.consume(expiredReset.token, 'RESET', { now: at(RESET_TTL) }),
    ).resolves.toBeNull();
  });

  it('rejects a token issued for another purpose and leaves it usable for the right purpose', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const issued = await service.issue(USER_ID, 'VERIFY', { now: NOW });

    await expect(service.consume(issued.token, 'RESET', { now: at(1000) })).resolves.toBeNull();
    expect(fake.rows[0]?.usedAt).toBeNull();
    await expect(service.consume(issued.token, 'VERIFY', { now: at(1000) })).resolves.toEqual({
      userId: USER_ID,
    });
  });

  it('revokes previously issued unused tokens of the same user and purpose on reissue', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const first = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const otherUser = await service.issue(OTHER_USER_ID, 'VERIFY', { now: NOW });
    const reset = await service.issue(USER_ID, 'RESET', { now: NOW });
    const second = await service.issue(USER_ID, 'VERIFY', { now: at(5000) });

    const firstRow = fake.rows.find((row) => row.tokenHash === sha256Hex(first.token));
    expect(firstRow?.usedAt).toEqual(at(5000));
    await expect(service.consume(first.token, 'VERIFY', { now: at(6000) })).resolves.toBeNull();
    await expect(service.consume(second.token, 'VERIFY', { now: at(6000) })).resolves.toEqual({
      userId: USER_ID,
    });
    await expect(service.consume(otherUser.token, 'VERIFY', { now: at(6000) })).resolves.toEqual({
      userId: OTHER_USER_ID,
    });
    await expect(service.consume(reset.token, 'RESET', { now: at(6000) })).resolves.toEqual({
      userId: USER_ID,
    });
  });

  it('revokes unused tokens of the given user and purpose only', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    const verify = await service.issue(USER_ID, 'VERIFY', { now: NOW });
    const reset = await service.issue(USER_ID, 'RESET', { now: NOW });
    const other = await service.issue(OTHER_USER_ID, 'VERIFY', { now: NOW });

    await expect(service.revokeAll(USER_ID, 'VERIFY', { now: at(1000) })).resolves.toBe(1);
    await expect(service.consume(verify.token, 'VERIFY', { now: at(2000) })).resolves.toBeNull();
    await expect(service.consume(reset.token, 'RESET', { now: at(2000) })).resolves.toEqual({
      userId: USER_ID,
    });
    await expect(service.consume(other.token, 'VERIFY', { now: at(2000) })).resolves.toEqual({
      userId: OTHER_USER_ID,
    });
    await expect(service.revokeAll(USER_ID, 'VERIFY', { now: at(3000) })).resolves.toBe(0);
  });

  it('returns null for unknown and empty tokens', async () => {
    const fake = createFakePrisma();
    const service = new ActionTokenService(fake.prisma);
    await expect(service.consume('', 'VERIFY')).resolves.toBeNull();
    await expect(service.consume('   ', 'RESET')).resolves.toBeNull();
    await expect(service.consume('unknown-token', 'VERIFY', { now: NOW })).resolves.toBeNull();
  });
});
