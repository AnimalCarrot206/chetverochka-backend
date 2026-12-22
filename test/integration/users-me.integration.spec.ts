import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { AccountStatus, PrismaClient, Role } from '../../src/generated/prisma/client.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { sha256Hex } from '../../src/modules/auth/token-hash.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';
const NEW_PASSWORD = 'New-Correct-Horse-Battery-2';

interface AuthResponseBody {
  data: {
    accessToken: string;
    user: { id: string; version: number };
  };
}

interface UserBody {
  data: {
    id: string;
    email: string;
    fullName: string;
    phone: string | null;
    role: string;
    status: string;
    verifiedAt: string | null;
    createdAt: string;
    version: number;
    supplier: {
      id: string;
      name: string;
      pickupAddress: string;
      version: number;
    } | null;
  };
}

interface CreatedUser {
  id: string;
  supplierId: string | null;
}

interface CreateUserOptions {
  phone?: string;
  supplier?: { name: string; pickupAddress: string };
}

function errorField(body: unknown): Record<string, unknown> {
  if (typeof body !== 'object' || body === null) {
    return {};
  }
  const error = (body as Record<string, unknown>).error;
  if (typeof error !== 'object' || error === null) {
    return {};
  }
  return error as Record<string, unknown>;
}

function errorCode(body: unknown): unknown {
  return errorField(body).code;
}

function errorMessage(body: unknown): unknown {
  return errorField(body).message;
}

function authBody(response: request.Response): AuthResponseBody {
  return response.body as AuthResponseBody;
}

function getSetCookies(response: request.Response): string[] {
  const header: unknown = response.headers['set-cookie'];
  if (Array.isArray(header)) {
    return header.map((value) => String(value));
  }
  if (typeof header === 'string') {
    return [header];
  }
  return [];
}

function refreshTokenFromResponse(response: request.Response): string {
  const setCookie = getSetCookies(response).find((cookie) =>
    cookie.startsWith('refreshToken='),
  );
  if (setCookie === undefined) {
    throw new Error('Expected refreshToken Set-Cookie header');
  }
  const pair = setCookie.split(';')[0] ?? '';
  const token = decodeURIComponent(pair.slice('refreshToken='.length));
  if (token === '') {
    throw new Error('Expected non-empty refreshToken cookie');
  }
  return token;
}

describe('Users me endpoints', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHasher: PasswordHasher;
  let passwordHash: string;

  async function createUser(
    email: string,
    role: Role = 'ORGANIZER',
    status: AccountStatus = 'ACTIVE',
    options: CreateUserOptions = {},
  ): Promise<CreatedUser> {
    const created = await prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: 'Тестовый пользователь',
        ...(options.phone === undefined ? {} : { phone: options.phone }),
        role,
        status,
        verifiedAt: status === 'UNVERIFIED' ? null : new Date(),
        ...(role === 'SUPPLIER'
          ? {
              supplier: {
                create: {
                  name: options.supplier?.name ?? 'ООО «Поставщик»',
                  pickupAddress:
                    options.supplier?.pickupAddress ?? 'г. Москва, ул. Складская, д. 1',
                },
              },
            }
          : {}),
      },
      select: { id: true, supplier: { select: { id: true } } },
    });
    return { id: created.id, supplierId: created.supplier?.id ?? null };
  }

  async function login(
    email: string,
    password: string = PASSWORD,
  ): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/login').send({ email, password });
  }

  function refreshRequest(token: string): request.Test {
    return request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Origin', process.env.APP_ORIGIN ?? 'http://localhost:8080')
      .set('X-CSRF-Guard', '1')
      .set('Cookie', `refreshToken=${encodeURIComponent(token)}`);
  }

  function getMe(accessToken?: string): request.Test {
    let req = request(app.getHttpServer()).get('/api/users/me');
    if (accessToken !== undefined) {
      req = req.set('Authorization', `Bearer ${accessToken}`);
    }
    return req;
  }

  function patchMe(accessToken: string, body: object): request.Test {
    return request(app.getHttpServer())
      .patch('/api/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);
  }

  function changePassword(accessToken: string, body: object): request.Test {
    return request(app.getHttpServer())
      .post('/api/users/me/password')
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);
  }

  beforeAll(async () => {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = createTestPrisma();
    passwordHasher = app.get(PasswordHasher);
    passwordHash = await passwordHasher.hash(PASSWORD);
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('returns 401 without token and 200 User with supplier for GET /users/me', async () => {
    const supplierUser = await createUser('supplier-me@example.com', 'SUPPLIER', 'ACTIVE', {
      phone: '+7 900 000-00-00',
      supplier: {
        name: 'ООО «Ромашка»',
        pickupAddress: 'г. Москва, ул. Складская, д. 1',
      },
    });

    const noToken = await getMe();
    expect(noToken.status).toBe(401);
    expect(errorCode(noToken.body)).toBe('UNAUTHENTICATED');

    const loginResponse = await login('supplier-me@example.com');
    expect(loginResponse.status).toBe(200);
    const accessToken = authBody(loginResponse).data.accessToken;

    const response = await getMe(accessToken);
    expect(response.status).toBe(200);
    const user = (response.body as UserBody).data;
    expect(Object.keys(user).sort()).toEqual([
      'createdAt',
      'email',
      'fullName',
      'id',
      'phone',
      'role',
      'status',
      'supplier',
      'verifiedAt',
      'version',
    ]);
    expect(user).toMatchObject({
      id: supplierUser.id,
      email: 'supplier-me@example.com',
      fullName: 'Тестовый пользователь',
      phone: '+7 900 000-00-00',
      role: 'SUPPLIER',
      status: 'ACTIVE',
      version: 1,
      supplier: {
        id: supplierUser.supplierId,
        name: 'ООО «Ромашка»',
        pickupAddress: 'г. Москва, ул. Складская, д. 1',
        version: 1,
      },
    });
    expect(typeof user.verifiedAt).toBe('string');
    expect(typeof user.createdAt).toBe('string');
    expect(user).not.toHaveProperty('passwordHash');
    expect(user).not.toHaveProperty('deletedAt');
    expect(user).not.toHaveProperty('updatedAt');

    const organizer = await createUser('organizer-me@example.com');
    const organizerLogin = await login('organizer-me@example.com');
    expect(organizerLogin.status).toBe(200);
    const organizerMe = await getMe(authBody(organizerLogin).data.accessToken);
    expect(organizerMe.status).toBe(200);
    expect((organizerMe.body as UserBody).data).toMatchObject({
      id: organizer.id,
      role: 'ORGANIZER',
      supplier: null,
    });
  });

  it('updates only fullName and phone with optimistic version and audit', async () => {
    const user = await createUser('patch-me@example.com');
    const loginResponse = await login('patch-me@example.com');
    expect(loginResponse.status).toBe(200);
    const accessToken = authBody(loginResponse).data.accessToken;
    const originalHash = passwordHash;

    const forbiddenCases: { field: string; value: string }[] = [
      { field: 'role', value: 'ADMIN' },
      { field: 'email', value: 'hacked@example.com' },
      { field: 'status', value: 'BLOCKED' },
      { field: 'passwordHash', value: 'new-hash' },
    ];
    for (const item of forbiddenCases) {
      const response = await patchMe(accessToken, {
        version: 1,
        fullName: 'Изменённое имя',
        [item.field]: item.value,
      });
      expect(response.status).toBe(400);
      expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    }

    const missingVersion = await patchMe(accessToken, { fullName: 'Без версии' });
    expect(missingVersion.status).toBe(400);
    expect(errorCode(missingVersion.body)).toBe('VALIDATION_ERROR');

    const emptyChanges = await patchMe(accessToken, { version: 1 });
    expect(emptyChanges.status).toBe(400);
    expect(errorCode(emptyChanges.body)).toBe('VALIDATION_ERROR');

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged).toMatchObject({
      email: 'patch-me@example.com',
      fullName: 'Тестовый пользователь',
      role: 'ORGANIZER',
      status: 'ACTIVE',
      version: 1,
      passwordHash: originalHash,
    });
    expect(await prisma.auditLog.count({ where: { action: 'profile.updated' } })).toBe(0);

    const updatedResponse = await patchMe(accessToken, {
      version: 1,
      fullName: '  Новое Имя  ',
      phone: '  +7 900 111-22-33  ',
    }).set('X-Request-Id', 'profile-trace-1');
    expect(updatedResponse.status).toBe(200);
    expect((updatedResponse.body as UserBody).data).toMatchObject({
      id: user.id,
      email: 'patch-me@example.com',
      fullName: 'Новое Имя',
      phone: '+7 900 111-22-33',
      role: 'ORGANIZER',
      status: 'ACTIVE',
      version: 2,
      supplier: null,
    });

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: user.id, action: 'profile.updated' },
    });
    expect(audit.actorId).toBe(user.id);
    expect(audit.traceId).toBe('profile-trace-1');
    expect(audit.changes).toEqual({ fullName: 'Новое Имя', phone: '+7 900 111-22-33' });
    expect(JSON.stringify(audit)).not.toContain(PASSWORD);

    const staleResponse = await patchMe(accessToken, {
      version: 1,
      fullName: 'Устаревшее имя',
    });
    expect(staleResponse.status).toBe(409);
    expect(errorCode(staleResponse.body)).toBe('VERSION_CONFLICT');

    const afterStale = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(afterStale).toMatchObject({
      fullName: 'Новое Имя',
      phone: '+7 900 111-22-33',
      version: 2,
      email: 'patch-me@example.com',
      role: 'ORGANIZER',
    });
    expect(await prisma.auditLog.count({ where: { action: 'profile.updated' } })).toBe(1);

    const clearPhone = await patchMe(accessToken, { version: 2, phone: null });
    expect(clearPhone.status).toBe(200);
    expect((clearPhone.body as UserBody).data).toMatchObject({
      fullName: 'Новое Имя',
      phone: null,
      version: 3,
    });
  });

  it('changes password, revokes other sessions and keeps current session active', async () => {
    const user = await createUser('password-me@example.com');

    const firstLogin = await login('password-me@example.com');
    expect(firstLogin.status).toBe(200);
    const firstToken = authBody(firstLogin).data.accessToken;
    const firstRefresh = refreshTokenFromResponse(firstLogin);

    const secondLogin = await login('password-me@example.com');
    expect(secondLogin.status).toBe(200);
    const secondToken = authBody(secondLogin).data.accessToken;
    const secondRefresh = refreshTokenFromResponse(secondLogin);

    const wrongCurrent = await changePassword(firstToken, {
      currentPassword: 'Wrong-Current-Password-1',
      newPassword: NEW_PASSWORD,
    });
    expect(wrongCurrent.status).toBe(400);
    expect(errorCode(wrongCurrent.body)).toBe('VALIDATION_ERROR');
    expect(errorMessage(wrongCurrent.body)).toBe('Не удалось изменить пароль');

    const shortNew = await changePassword(firstToken, {
      currentPassword: PASSWORD,
      newPassword: 'short-pass1',
    });
    expect(shortNew.status).toBe(400);
    expect(errorCode(shortNew.body)).toBe('VALIDATION_ERROR');

    const afterFailures = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(afterFailures.passwordHash).toBe(passwordHash);
    expect(await prisma.auditLog.count({ where: { action: 'password.changed' } })).toBe(0);
    const sessionsAfterFailures = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessionsAfterFailures).toHaveLength(2);
    expect(sessionsAfterFailures.every((session) => session.revokedAt === null)).toBe(true);

    const changed = await changePassword(firstToken, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    }).set('X-Request-Id', 'password-trace-1');
    expect(changed.status).toBe(200);
    expect(changed.body).toEqual({ data: { ok: true } });

    const updatedUser = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updatedUser.passwordHash).not.toBe(passwordHash);
    expect(updatedUser.passwordHash.startsWith('$argon2id$')).toBe(true);
    expect(await passwordHasher.verify(updatedUser.passwordHash, NEW_PASSWORD)).toBe(true);
    expect(await passwordHasher.verify(updatedUser.passwordHash, PASSWORD)).toBe(false);
    expect(updatedUser.email).toBe('password-me@example.com');
    expect(updatedUser.version).toBe(1);

    const firstSession = await prisma.session.findUniqueOrThrow({
      where: { refreshHash: sha256Hex(firstRefresh) },
    });
    const secondSession = await prisma.session.findUniqueOrThrow({
      where: { refreshHash: sha256Hex(secondRefresh) },
    });
    expect(firstSession.revokedAt).toBeNull();
    expect(secondSession.revokedAt).toBeInstanceOf(Date);
    expect(await prisma.session.count({ where: { userId: user.id } })).toBe(2);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: user.id, action: 'password.changed' },
    });
    expect(audit.actorId).toBe(user.id);
    expect(audit.traceId).toBe('password-trace-1');
    expect(audit.changes).toEqual({ sessionsRevoked: 1 });
    const auditText = JSON.stringify(audit);
    expect(auditText).not.toContain(PASSWORD);
    expect(auditText).not.toContain(NEW_PASSWORD);
    expect(auditText).not.toContain(updatedUser.passwordHash);
    expect(auditText).not.toContain(firstRefresh);
    expect(auditText).not.toContain(secondRefresh);

    const oldPasswordLogin = await login('password-me@example.com', PASSWORD);
    expect(oldPasswordLogin.status).toBe(401);
    expect(errorCode(oldPasswordLogin.body)).toBe('UNAUTHENTICATED');

    const secondDeviceRefresh = await refreshRequest(secondRefresh);
    expect(secondDeviceRefresh.status).toBe(401);
    expect(errorCode(secondDeviceRefresh.body)).toBe('SESSION_EXPIRED');

    const secondDeviceMe = await getMe(secondToken);
    expect(secondDeviceMe.status).toBe(401);
    expect(errorCode(secondDeviceMe.body)).toBe('SESSION_EXPIRED');

    const currentDeviceMe = await getMe(firstToken);
    expect(currentDeviceMe.status).toBe(200);
    expect((currentDeviceMe.body as UserBody).data.id).toBe(user.id);

    const currentDeviceRefresh = await refreshRequest(firstRefresh);
    expect(currentDeviceRefresh.status).toBe(200);
    expect(authBody(currentDeviceRefresh).data.user.id).toBe(user.id);

    const newPasswordLogin = await login('password-me@example.com', NEW_PASSWORD);
    expect(newPasswordLogin.status).toBe(200);
    expect(authBody(newPasswordLogin).data.user.id).toBe(user.id);
  });
});
