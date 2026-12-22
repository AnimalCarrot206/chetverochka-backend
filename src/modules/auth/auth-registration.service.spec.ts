import { AuthRegistrationService, type RegisterInput } from './auth-registration.service.js';
import type { ActionTokenService } from './action-token.service.js';
import type { PasswordHasher } from './password-hasher.js';
import { ApiError } from '../../common/errors/api-error.js';
import type { AuditEntry, AuditService } from '../../infrastructure/audit/audit.service.js';
import type {
  AdminPrivilegedVerifiedMailParams,
  MailerService,
  VerificationMailParams,
} from '../../infrastructure/mail/mailer.service.js';
import type { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { NotificationsService } from '../notifications/notifications.service.js';

interface VerifyUserRow {
  id: string;
  email: string;
  fullName: string;
  role: 'ORGANIZER' | 'PURCHASER' | 'SUPPLIER' | 'COURIER';
  status: 'UNVERIFIED' | 'ACTIVE' | 'PENDING';
  deletedAt: Date | null;
  version: number;
}

interface AdminRow {
  id: string;
  email: string;
  fullName: string;
}

interface UserCreateData {
  email: string;
  passwordHash: string;
  fullName: string;
  phone: string | null;
  role: string;
  status: string;
}

interface SupplierCreateData {
  userId: string;
  name: string;
  pickupAddress: string;
}

interface IssuedCall {
  userId: string;
  purpose: string;
  usedTx: boolean;
}

interface ConsumedCall {
  rawToken: string;
  purpose: string;
  usedTx: boolean;
}

interface Harness {
  service: AuthRegistrationService;
  state: {
    lookupUser: {
      id: string;
      email: string;
      fullName: string;
      status: string;
      deletedAt: Date | null;
    } | null;
    verifyUser: VerifyUserRow | null;
    consumeResult: { userId: string } | null;
    admins: AdminRow[];
    mailFails: boolean;
  };
  calls: {
    userCreates: UserCreateData[];
    supplierCreates: SupplierCreateData[];
    issued: IssuedCall[];
    consumed: ConsumedCall[];
    audits: { entry: AuditEntry; usedTx: boolean }[];
    verificationMails: VerificationMailParams[];
    adminMails: AdminPrivilegedVerifiedMailParams[];
    hashed: { password: string; field: string }[];
    userUpdates: number;
    adminQueries: number;
  };
}

function createHarness(): Harness {
  const state: Harness['state'] = {
    lookupUser: null,
    verifyUser: null,
    consumeResult: null,
    admins: [],
    mailFails: false,
  };
  const calls: Harness['calls'] = {
    userCreates: [],
    supplierCreates: [],
    issued: [],
    consumed: [],
    audits: [],
    verificationMails: [],
    adminMails: [],
    hashed: [],
    userUpdates: 0,
    adminQueries: 0,
  };
  let tokenCounter = 0;

  const tx = {
    user: {
      create: (args: { data: UserCreateData }): Promise<{ id: string; status: string }> => {
        calls.userCreates.push(args.data);
        return Promise.resolve({ id: 'user-new', status: 'UNVERIFIED' });
      },
      findUnique: (): Promise<VerifyUserRow | null> => Promise.resolve(state.verifyUser),
      update: (): Promise<{ version: number }> => {
        calls.userUpdates += 1;
        return Promise.resolve({ version: 2 });
      },
      findMany: (): Promise<AdminRow[]> => {
        calls.adminQueries += 1;
        return Promise.resolve(state.admins);
      },
    },
    supplier: {
      create: (args: { data: SupplierCreateData }): Promise<{ id: string }> => {
        calls.supplierCreates.push(args.data);
        return Promise.resolve({ id: 'supplier-new' });
      },
    },
  };

  const prisma = {
    user: {
      findUnique: (args: { where: { email?: string; id?: string } }): Promise<unknown> => {
        if (args.where.email !== undefined) {
          return Promise.resolve(state.lookupUser);
        }
        return Promise.resolve(state.verifyUser);
      },
    },
    $transaction: async <T>(fn: (client: unknown) => Promise<T>): Promise<T> => fn(tx),
  } as unknown as PrismaService;

  const passwordHasher = {
    hash: (password: string, field = 'password'): Promise<string> => {
      calls.hashed.push({ password, field });
      return Promise.resolve(`hash:${password}`);
    },
    verify: (): Promise<boolean> => Promise.resolve(false),
    assertPolicy: (): void => undefined,
  } as unknown as PasswordHasher;

  const actionTokens = {
    issue: (
      userId: string,
      purpose: string,
      options: { tx?: unknown } = {},
    ): Promise<{ id: string; token: string; expiresAt: Date }> => {
      tokenCounter += 1;
      const token = `raw-token-${tokenCounter}`;
      calls.issued.push({ userId, purpose, usedTx: options.tx !== undefined });
      return Promise.resolve({ id: `token-${tokenCounter}`, token, expiresAt: new Date(0) });
    },
    consume: (
      rawToken: string,
      purpose: string,
      options: { tx?: unknown } = {},
    ): Promise<{ userId: string } | null> => {
      calls.consumed.push({ rawToken, purpose, usedTx: options.tx !== undefined });
      return Promise.resolve(state.consumeResult);
    },
    revokeAll: (): Promise<number> => Promise.resolve(0),
  } as unknown as ActionTokenService;

  const mailer = {
    sendVerificationEmail: (params: VerificationMailParams): Promise<boolean> => {
      if (state.mailFails) {
        return Promise.reject(new Error('SMTP unavailable'));
      }
      calls.verificationMails.push(params);
      return Promise.resolve(true);
    },
    sendAdminPrivilegedVerifiedEmail: (
      params: AdminPrivilegedVerifiedMailParams,
    ): Promise<boolean> => {
      calls.adminMails.push(params);
      return Promise.resolve(true);
    },
  } as unknown as MailerService;

  const audit = {
    write: (entry: AuditEntry, db?: unknown): Promise<void> => {
      calls.audits.push({ entry, usedTx: db !== undefined });
      return Promise.resolve();
    },
  } as unknown as AuditService;

  const notifications = {
    createMany: (): Promise<void> => Promise.resolve(),
  } as unknown as NotificationsService;

  return {
    service: new AuthRegistrationService(
      prisma,
      passwordHasher,
      actionTokens,
      mailer,
      audit,
      notifications,
    ),
    state,
    calls,
  };
}

function registerInput(overrides: Partial<RegisterInput> = {}): RegisterInput {
  return {
    email: '  User@Example.COM ',
    password: '  Secret-pass-1  ',
    fullName: '  Иван Тестов  ',
    role: 'ORGANIZER',
    ...overrides,
  };
}

async function captureApiError(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected ApiError');
}

describe('AuthRegistrationService', () => {
  it('rejects ADMIN role without any database or mail side effects', async () => {
    const harness = createHarness();
    const error = await captureApiError(
      harness.service.register(registerInput({ role: 'ADMIN' }), 'trace-1'),
    );
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(harness.calls.userCreates).toHaveLength(0);
    expect(harness.calls.issued).toHaveLength(0);
    expect(harness.calls.audits).toHaveLength(0);
    expect(harness.calls.verificationMails).toHaveLength(0);
  });

  it('rejects SUPPLIER without supplierName and pickupAddress', async () => {
    const harness = createHarness();
    const error = await captureApiError(
      harness.service.register(registerInput({ role: 'SUPPLIER', supplierName: '  ' }), 'trace-1'),
    );
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({
      code: 'VALIDATION_ERROR',
      details: { fields: [{ field: 'supplierName' }, { field: 'pickupAddress' }] },
    });
    expect(harness.calls.userCreates).toHaveLength(0);
  });

  it('rejects duplicate email without hashing or creating records', async () => {
    const harness = createHarness();
    harness.state.lookupUser = {
      id: 'existing-user',
      email: 'user@example.com',
      fullName: 'Существующий',
      status: 'ACTIVE',
      deletedAt: null,
    };
    const error = await captureApiError(harness.service.register(registerInput(), 'trace-1'));
    expect(error.getStatus()).toBe(409);
    expect(error.getResponse()).toMatchObject({ code: 'EMAIL_TAKEN' });
    expect(harness.calls.hashed).toHaveLength(0);
    expect(harness.calls.userCreates).toHaveLength(0);
  });

  it('creates SUPPLIER user, supplier, token and audit in one transaction and keeps password spaces', async () => {
    const harness = createHarness();
    const result = await harness.service.register(
      registerInput({
        role: 'SUPPLIER',
        phone: '   ',
        supplierName: ' Поставщик ',
        pickupAddress: ' Адрес склада ',
      }),
      'trace-register',
    );

    expect(result).toEqual({ id: 'user-new', status: 'UNVERIFIED' });
    expect(harness.calls.hashed).toEqual([{ password: '  Secret-pass-1  ', field: 'password' }]);
    expect(harness.calls.userCreates).toEqual([
      {
        email: 'user@example.com',
        passwordHash: 'hash:  Secret-pass-1  ',
        fullName: 'Иван Тестов',
        phone: null,
        role: 'SUPPLIER',
        status: 'UNVERIFIED',
      },
    ]);
    expect(harness.calls.supplierCreates).toEqual([
      { userId: 'user-new', name: 'Поставщик', pickupAddress: 'Адрес склада' },
    ]);
    expect(harness.calls.issued).toEqual([{ userId: 'user-new', purpose: 'VERIFY', usedTx: true }]);
    expect(harness.calls.audits).toEqual([
      {
        entry: {
          actorId: 'user-new',
          entity: 'User',
          entityId: 'user-new',
          action: 'registered',
          changes: { role: 'SUPPLIER', status: 'UNVERIFIED' },
          traceId: 'trace-register',
        },
        usedTx: true,
      },
    ]);
    expect(harness.calls.verificationMails).toEqual([
      { to: 'user@example.com', fullName: 'Иван Тестов', token: 'raw-token-1' },
    ]);
  });

  it('still resolves registration when mail delivery throws', async () => {
    const harness = createHarness();
    harness.state.mailFails = true;
    await expect(harness.service.register(registerInput(), 'trace-1')).resolves.toEqual({
      id: 'user-new',
      status: 'UNVERIFIED',
    });
    expect(harness.calls.userCreates).toHaveLength(1);
    expect(harness.calls.verificationMails).toHaveLength(0);
  });

  it('verifies ORGANIZER to ACTIVE and records the status change in audit', async () => {
    const harness = createHarness();
    harness.state.consumeResult = { userId: 'user-1' };
    harness.state.verifyUser = {
      id: 'user-1',
      email: 'organizer@example.com',
      fullName: 'Анна',
      role: 'ORGANIZER',
      status: 'UNVERIFIED',
      deletedAt: null,
      version: 1,
    };

    await expect(harness.service.verify('token-1', 'trace-verify')).resolves.toEqual({
      status: 'ACTIVE',
    });
    expect(harness.calls.consumed).toEqual([
      { rawToken: 'token-1', purpose: 'VERIFY', usedTx: true },
    ]);
    expect(harness.calls.adminQueries).toBe(0);
    expect(harness.calls.audits).toEqual([
      {
        entry: {
          actorId: 'user-1',
          entity: 'User',
          entityId: 'user-1',
          action: 'email.verified',
          changes: {
            status: { from: 'UNVERIFIED', to: 'ACTIVE' },
            role: 'ORGANIZER',
            version: { from: 1, to: 2 },
          },
          traceId: 'trace-verify',
        },
        usedTx: true,
      },
    ]);
    expect(harness.calls.adminMails).toHaveLength(0);
  });

  it('moves SUPPLIER to PENDING and notifies active administrators', async () => {
    const harness = createHarness();
    harness.state.consumeResult = { userId: 'user-2' };
    harness.state.verifyUser = {
      id: 'user-2',
      email: 'supplier@example.com',
      fullName: 'Пётр',
      role: 'SUPPLIER',
      status: 'UNVERIFIED',
      deletedAt: null,
      version: 1,
    };
    harness.state.admins = [
      { id: 'admin-1', email: 'admin@example.com', fullName: 'Администратор' },
    ];

    await expect(harness.service.verify('token-2', 'trace-verify')).resolves.toEqual({
      status: 'PENDING',
    });
    expect(harness.calls.audits[0]?.entry.changes).toMatchObject({
      status: { from: 'UNVERIFIED', to: 'PENDING' },
      role: 'SUPPLIER',
      adminNotification: { recipients: 1 },
    });
    expect(harness.calls.adminMails).toEqual([
      {
        to: 'admin@example.com',
        adminFullName: 'Администратор',
        applicantFullName: 'Пётр',
        applicantEmail: 'supplier@example.com',
        applicantRole: 'SUPPLIER',
      },
    ]);
  });

  it('rejects an invalid or already used VERIFY token without changing data', async () => {
    const harness = createHarness();
    harness.state.consumeResult = null;
    const error = await captureApiError(harness.service.verify('bad-token', 'trace-1'));
    expect(error.getStatus()).toBe(400);
    expect(error.getResponse()).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(harness.calls.userUpdates).toBe(0);
    expect(harness.calls.audits).toHaveLength(0);
    expect(harness.calls.adminMails).toHaveLength(0);
  });

  it('rejects an empty token before opening a transaction', async () => {
    const harness = createHarness();
    const error = await captureApiError(harness.service.verify('   ', 'trace-1'));
    expect(error.getStatus()).toBe(400);
    expect(harness.calls.consumed).toHaveLength(0);
  });

  it('resend is a no-op for unknown and non-UNVERIFIED users and issues a token for UNVERIFIED', async () => {
    const harness = createHarness();
    await harness.service.resend(' Unknown@Example.com ');
    expect(harness.calls.issued).toHaveLength(0);
    expect(harness.calls.verificationMails).toHaveLength(0);

    harness.state.lookupUser = {
      id: 'user-3',
      email: 'pending@example.com',
      fullName: 'Ожидающий',
      status: 'PENDING',
      deletedAt: null,
    };
    await harness.service.resend('pending@example.com');
    expect(harness.calls.issued).toHaveLength(0);
    expect(harness.calls.verificationMails).toHaveLength(0);

    harness.state.lookupUser = {
      id: 'user-4',
      email: 'unverified@example.com',
      fullName: 'Новый',
      status: 'UNVERIFIED',
      deletedAt: null,
    };
    await harness.service.resend('  UNVERIFIED@Example.com ');
    expect(harness.calls.issued).toEqual([{ userId: 'user-4', purpose: 'VERIFY', usedTx: false }]);
    expect(harness.calls.verificationMails).toEqual([
      { to: 'unverified@example.com', fullName: 'Новый', token: 'raw-token-1' },
    ]);
  });
});
