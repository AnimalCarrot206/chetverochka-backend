import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  AuditService,
  assertAuditChangesSafe,
  type AuditChanges,
  type AuditEntry,
} from './audit.service.js';

interface AuditCreateData {
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  changes: Prisma.InputJsonObject;
  traceId: string;
}

function createFake(): {
  prisma: PrismaService;
  tx: Prisma.TransactionClient;
  rootCalls: AuditCreateData[];
  txCalls: AuditCreateData[];
} {
  const rootCalls: AuditCreateData[] = [];
  const txCalls: AuditCreateData[] = [];
  const makeDb = (sink: AuditCreateData[]) => ({
    auditLog: {
      create: (args: { data: AuditCreateData }): Promise<{ id: string }> => {
        sink.push(args.data);
        return Promise.resolve({ id: 'audit-1' });
      },
    },
  });
  return {
    prisma: makeDb(rootCalls) as unknown as PrismaService,
    tx: makeDb(txCalls) as unknown as Prisma.TransactionClient,
    rootCalls,
    txCalls,
  };
}

const ENTRY: AuditEntry = {
  actorId: '10000000-0000-4000-8000-000000000001',
  entity: 'User',
  entityId: '10000000-0000-4000-8000-000000000010',
  action: 'user.approved',
  changes: { status: { from: 'PENDING', to: 'ACTIVE' }, version: { from: 1, to: 2 } },
  traceId: 'trace-001',
};

describe('AuditService', () => {
  it('writes the entry through the provided transaction client', async () => {
    const fake = createFake();
    const service = new AuditService(fake.prisma);

    await service.write(ENTRY, fake.tx);

    expect(fake.rootCalls).toHaveLength(0);
    expect(fake.txCalls).toEqual([ENTRY]);
  });

  it('uses the root client when no transaction client is passed', async () => {
    const fake = createFake();
    const service = new AuditService(fake.prisma);

    await service.write({ ...ENTRY, actorId: null, action: 'user.password-reset' });

    expect(fake.rootCalls).toHaveLength(1);
    expect(fake.rootCalls[0]?.actorId).toBeNull();
    expect(fake.rootCalls[0]?.action).toBe('user.password-reset');
  });

  it('accepts statuses, versions, roles, reasons and nested facts', async () => {
    const fake = createFake();
    const service = new AuditService(fake.prisma);
    const changes: AuditChanges = {
      status: { from: 'PENDING', to: 'REJECTED' },
      version: 3,
      role: 'PURCHASER',
      reason: 'Документы неполные',
      nested: { approved: true, attempts: 2, tags: ['a', 'b'], note: null },
    };

    await service.write({ ...ENTRY, changes }, fake.tx);

    expect(fake.txCalls).toHaveLength(1);
    expect(fake.txCalls[0]?.changes).toEqual(changes);
  });

  it('rejects changes with sensitive keys anywhere in the object and does not write them', async () => {
    const fake = createFake();
    const service = new AuditService(fake.prisma);
    const cases: AuditChanges[] = [
      { password: 'super-secret-value' },
      { nested: { refreshToken: 'super-secret-value' } },
      { items: [{ tokenHash: 'super-secret-value' }] },
      { Authorization: 'super-secret-value' },
      { cookie: 'super-secret-value' },
      { newPasswordHash: 'super-secret-value' },
      { clientSecret: 'super-secret-value' },
      { csrfGuard: 'super-secret-value' },
    ];

    for (const changes of cases) {
      let caught: unknown;
      try {
        await service.write({ ...ENTRY, changes }, fake.tx);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      const message = (caught as Error).message;
      expect(message).toMatch(/sensitive fields/);
      expect(message).not.toContain('super-secret-value');
    }
    expect(fake.txCalls).toHaveLength(0);
    expect(() => {
      assertAuditChangesSafe({ status: 'ACTIVE' });
    }).not.toThrow();
  });

  it('rejects empty required fields', async () => {
    const fake = createFake();
    const service = new AuditService(fake.prisma);
    const invalid: AuditEntry[] = [
      { ...ENTRY, entity: '  ' },
      { ...ENTRY, entityId: '' },
      { ...ENTRY, action: '' },
      { ...ENTRY, traceId: '   ' },
    ];

    for (const entry of invalid) {
      await expect(service.write(entry, fake.tx)).rejects.toThrow(/must be a non-empty string/);
    }
    expect(fake.txCalls).toHaveLength(0);
  });
});
