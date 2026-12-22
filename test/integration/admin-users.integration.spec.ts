import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { AccountStatus, PrismaClient, Role } from '../../src/generated/prisma/client.js';
import {
  MailerService,
  type AccountBlockedMailParams,
  type RegistrationRejectedMailParams,
  type VerificationMailParams,
} from '../../src/infrastructure/mail/mailer.service.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { sha256Hex } from '../../src/modules/auth/token-hash.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';
const ADMIN_PASSWORD = 'New-Admin-Password-1';
const APP_ORIGIN = 'http://localhost:8080';

interface AuthBody {
  data: {
    accessToken: string;
    user: { id: string; role: string; status: string; version: number };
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
    supplier: null;
  };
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

function authBody(response: request.Response): AuthBody {
  return response.body as AuthBody;
}

function refreshTokenFromResponse(response: request.Response): string {
  const header: unknown = response.headers['set-cookie'];
  const cookies = Array.isArray(header)
    ? header.map((value) => String(value))
    : typeof header === 'string'
      ? [header]
      : [];
  const setCookie = cookies.find((cookie) => cookie.startsWith('refreshToken='));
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

describe('Admin users, admins and audit', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let inviteMails: VerificationMailParams[] = [];
  let approvedMails: { to: string; fullName: string }[] = [];
  let rejectedMails: RegistrationRejectedMailParams[] = [];
  let blockedMails: AccountBlockedMailParams[] = [];

  async function createUser(
    email: string,
    options: {
      role?: Role;
      status?: AccountStatus;
      fullName?: string;
      verifiedAt?: Date | null;
    } = {},
  ): Promise<{ id: string }> {
    return prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: options.fullName ?? 'Тестовый пользователь',
        role: options.role ?? 'ORGANIZER',
        status: options.status ?? 'ACTIVE',
        verifiedAt:
          options.verifiedAt === undefined
            ? (options.status ?? 'ACTIVE') === 'UNVERIFIED'
              ? null
              : new Date()
            : options.verifiedAt,
      },
      select: { id: true },
    });
  }

  async function login(email: string, password: string = PASSWORD): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/login').send({ email, password });
  }

  async function createAdminWithToken(email: string): Promise<{ id: string; token: string }> {
    const admin = await createUser(email, {
      role: 'ADMIN',
      status: 'ACTIVE',
      fullName: 'Администратор Тестовый',
    });
    const response = await login(email);
    expect(response.status).toBe(200);
    return { id: admin.id, token: authBody(response).data.accessToken };
  }

  function refreshRequest(token: string): request.Test {
    return request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Origin', APP_ORIGIN)
      .set('X-CSRF-Guard', '1')
      .set('Cookie', `refreshToken=${encodeURIComponent(token)}`);
  }

  function adminRequest(
    method: 'get' | 'post',
    path: string,
    token: string,
    body?: object,
  ): request.Test {
    let req = request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
    if (body !== undefined) {
      req = req.send(body);
    }
    return req;
  }

  beforeAll(async () => {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = createTestPrisma();
    passwordHash = await app.get(PasswordHasher).hash(PASSWORD);
    const mailer = app.get(MailerService);
    mailer.sendAdminInviteEmail = (params) => {
      inviteMails.push(params);
      return Promise.resolve(true);
    };
    mailer.sendRegistrationApprovedEmail = (params) => {
      approvedMails.push(params);
      return Promise.resolve(true);
    };
    mailer.sendRegistrationRejectedEmail = (params) => {
      rejectedMails.push(params);
      return Promise.resolve(true);
    };
    mailer.sendAccountBlockedEmail = (params) => {
      blockedMails.push(params);
      return Promise.resolve(true);
    };
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    inviteMails = [];
    approvedMails = [];
    rejectedMails = [];
    blockedMails = [];
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('requires ADMIN and rejects non-admin users on every admin route', async () => {
    const admin = await createAdminWithToken('admin-access@example.com');
    const target = await createUser('pending-access@example.com', {
      role: 'PURCHASER',
      status: 'PENDING',
      fullName: 'Ожидающий',
    });
    await createUser('organizer-access@example.com');
    const organizerLogin = await login('organizer-access@example.com');
    expect(organizerLogin.status).toBe(200);
    const organizerToken = authBody(organizerLogin).data.accessToken;

    const routes: { method: 'get' | 'post'; path: string; body?: object }[] = [
      { method: 'get', path: '/api/admin/users' },
      { method: 'get', path: `/api/admin/users/${target.id}` },
      {
        method: 'post',
        path: `/api/admin/users/${target.id}/approve`,
        body: { version: 1 },
      },
      {
        method: 'post',
        path: `/api/admin/users/${target.id}/reject`,
        body: { version: 1, reason: 'Причина' },
      },
      {
        method: 'post',
        path: `/api/admin/users/${target.id}/block`,
        body: { version: 1, reason: 'Причина' },
      },
      {
        method: 'post',
        path: `/api/admin/users/${target.id}/unblock`,
        body: { version: 1 },
      },
      {
        method: 'post',
        path: '/api/admin/admins',
        body: { fullName: 'Новый Админ', email: 'new-admin-access@example.com' },
      },
      { method: 'get', path: '/api/admin/audit' },
    ];

    for (const route of routes) {
      let anonymous = request(app.getHttpServer())[route.method](route.path);
      if (route.body !== undefined) {
        anonymous = anonymous.send(route.body);
      }
      const noToken = await anonymous;
      expect(noToken.status).toBe(401);
      expect(errorCode(noToken.body)).toBe('UNAUTHENTICATED');

      const forbidden = await adminRequest(route.method, route.path, organizerToken, route.body);
      expect(forbidden.status).toBe(403);
      expect(errorCode(forbidden.body)).toBe('FORBIDDEN');
    }

    const user = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(user.status).toBe('PENDING');
    expect(user.version).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'admin.invited' } })).toBe(0);

    const adminList = await adminRequest('get', '/api/admin/users', admin.token);
    expect(adminList.status).toBe(200);
  });

  it('lists users with filters, search, pagination, whitelist sorting and validates query', async () => {
    const admin = await createAdminWithToken('admin-list@example.com');
    const annaPending = await createUser('anna.pending@example.com', {
      role: 'PURCHASER',
      status: 'PENDING',
      fullName: 'Анна Ожидающая',
    });
    const borisPending = await createUser('boris.pending@example.com', {
      role: 'COURIER',
      status: 'PENDING',
      fullName: 'Борис Курьер',
    });
    const annaActive = await createUser('anna.active@example.com', {
      role: 'ORGANIZER',
      status: 'ACTIVE',
      fullName: 'Анна Активная',
    });
    await createUser('pavel.active@example.com', {
      role: 'PURCHASER',
      status: 'ACTIVE',
      fullName: 'Павел Закупщик',
    });

    const filtered = await adminRequest(
      'get',
      '/api/admin/users?role=PURCHASER&status=PENDING',
      admin.token,
    );
    expect(filtered.status).toBe(200);
    const filteredBody = filtered.body as {
      data: UserBody['data'][];
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(filteredBody.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expect(filteredBody.data).toHaveLength(1);
    expect(filteredBody.data[0]?.id).toBe(annaPending.id);
    expect(Object.keys(filteredBody.data[0] ?? {}).sort()).toEqual([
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

    const searched = await adminRequest(
      'get',
      `/api/admin/users?q=${encodeURIComponent('  АННА  ')}`,
      admin.token,
    );
    expect(searched.status).toBe(200);
    const searchedIds = (searched.body as { data: { id: string }[] }).data
      .map((user) => user.id)
      .sort();
    expect(searchedIds).toEqual([annaActive.id, annaPending.id].sort());

    const byEmail = await adminRequest(
      'get',
      `/api/admin/users?q=${encodeURIComponent('BORIS.PENDING@EXAMPLE.COM')}`,
      admin.token,
    );
    expect(byEmail.status).toBe(200);
    expect((byEmail.body as { data: { id: string }[] }).data.map((user) => user.id)).toEqual([
      borisPending.id,
    ]);

    const sortedFirst = await adminRequest(
      'get',
      '/api/admin/users?sort=email&direction=asc&page=1&pageSize=2',
      admin.token,
    );
    expect(sortedFirst.status).toBe(200);
    const sortedFirstBody = sortedFirst.body as {
      data: { email: string }[];
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(sortedFirstBody.meta).toEqual({ page: 1, pageSize: 2, total: 5, totalPages: 3 });
    expect(sortedFirstBody.data.map((user) => user.email)).toEqual([
      'admin-list@example.com',
      'anna.active@example.com',
    ]);

    const sortedThird = await adminRequest(
      'get',
      '/api/admin/users?sort=email&direction=asc&page=3&pageSize=2',
      admin.token,
    );
    expect(sortedThird.status).toBe(200);
    expect(
      (sortedThird.body as { data: { email: string }[] }).data.map((user) => user.email),
    ).toEqual(['pavel.active@example.com']);

    const detail = await adminRequest('get', `/api/admin/users/${borisPending.id}`, admin.token);
    expect(detail.status).toBe(200);
    expect((detail.body as UserBody).data).toMatchObject({
      id: borisPending.id,
      role: 'COURIER',
      status: 'PENDING',
      version: 1,
    });
    expect((detail.body as UserBody).data).not.toHaveProperty('passwordHash');

    const missing = await adminRequest(
      'get',
      '/api/admin/users/10000000-0000-4000-8000-000000000099',
      admin.token,
    );
    expect(missing.status).toBe(404);
    expect(errorCode(missing.body)).toBe('NOT_FOUND');

    const invalidId = await adminRequest('get', '/api/admin/users/not-a-uuid', admin.token);
    expect(invalidId.status).toBe(404);
    expect(errorCode(invalidId.body)).toBe('NOT_FOUND');

    const invalidQueries = [
      '/api/admin/users?sort=passwordHash',
      '/api/admin/users?sort=createdAt&direction=sideways',
      '/api/admin/users?page=0',
      '/api/admin/users?pageSize=101',
      `/api/admin/users?q=${'a'.repeat(101)}`,
      '/api/admin/users?role=SUPERUSER',
      '/api/admin/users?unknown=1',
    ];
    for (const path of invalidQueries) {
      const response = await adminRequest('get', path, admin.token);
      expect(response.status).toBe(400);
      expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    }
  });

  it('approves PENDING user, writes audit and mail, and rejects repeated or stale transitions', async () => {
    const admin = await createAdminWithToken('admin-approve@example.com');
    const target = await createUser('approve-target@example.com', {
      role: 'PURCHASER',
      status: 'PENDING',
      fullName: 'Заявитель Одобряемый',
    });
    await createUser('approve-target-2@example.com', {
      role: 'SUPPLIER',
      status: 'PENDING',
      fullName: 'Заявитель Второй',
    });

    const missingVersion = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      {},
    );
    expect(missingVersion.status).toBe(400);
    expect(errorCode(missingVersion.body)).toBe('VALIDATION_ERROR');

    const extraFields = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      { version: 1, role: 'ADMIN', email: 'hacked@example.com' },
    );
    expect(extraFields.status).toBe(400);
    expect(errorCode(extraFields.body)).toBe('VALIDATION_ERROR');

    const approved = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      { version: 1 },
    ).set('X-Request-Id', 'approve-trace-1');
    expect(approved.status).toBe(200);
    expect((approved.body as UserBody).data).toMatchObject({
      id: target.id,
      email: 'approve-target@example.com',
      role: 'PURCHASER',
      status: 'ACTIVE',
      version: 2,
    });
    expect((approved.body as UserBody).data).not.toHaveProperty('passwordHash');

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: target.id, action: 'user.approved' },
    });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.traceId).toBe('approve-trace-1');
    expect(audit.changes).toMatchObject({
      status: { from: 'PENDING', to: 'ACTIVE' },
      role: 'PURCHASER',
      version: { from: 1, to: 2 },
    });
    expect(approvedMails).toEqual([
      { to: 'approve-target@example.com', fullName: 'Заявитель Одобряемый' },
    ]);

    const repeatedCurrent = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      { version: 2 },
    );
    expect(repeatedCurrent.status).toBe(409);
    expect(errorCode(repeatedCurrent.body)).toBe('INVALID_STATE');

    const repeatedStale = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      { version: 1 },
    );
    expect(repeatedStale.status).toBe(409);
    expect(errorCode(repeatedStale.body)).toBe('INVALID_STATE');

    const second = await prisma.user.findUniqueOrThrow({
      where: { email: 'approve-target-2@example.com' },
    });
    const stale = await adminRequest('post', `/api/admin/users/${second.id}/approve`, admin.token, {
      version: 99,
    });
    expect(stale.status).toBe(409);
    expect(errorCode(stale.body)).toBe('VERSION_CONFLICT');
    const afterStale = await prisma.user.findUniqueOrThrow({ where: { id: second.id } });
    expect(afterStale).toMatchObject({ status: 'PENDING', version: 1 });

    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
    expect(unchanged).toMatchObject({
      role: 'PURCHASER',
      email: 'approve-target@example.com',
      status: 'ACTIVE',
      version: 2,
    });
    expect(approvedMails).toHaveLength(1);

    const missing = await adminRequest(
      'post',
      '/api/admin/users/10000000-0000-4000-8000-000000000099/approve',
      admin.token,
      { version: 1 },
    );
    expect(missing.status).toBe(404);
    expect(errorCode(missing.body)).toBe('NOT_FOUND');
  });

  it('rejects PENDING user with a required reason, audit and email', async () => {
    const admin = await createAdminWithToken('admin-reject@example.com');
    const target = await createUser('reject-target@example.com', {
      role: 'COURIER',
      status: 'PENDING',
      fullName: 'Курьер Отклоняемый',
    });
    const active = await createUser('reject-active@example.com', {
      role: 'COURIER',
      status: 'ACTIVE',
    });

    const missingReason = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/reject`,
      admin.token,
      { version: 1 },
    );
    expect(missingReason.status).toBe(400);
    expect(errorCode(missingReason.body)).toBe('VALIDATION_ERROR');

    const blankReason = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/reject`,
      admin.token,
      { version: 1, reason: '   ' },
    );
    expect(blankReason.status).toBe(400);
    expect(errorCode(blankReason.body)).toBe('VALIDATION_ERROR');

    const rejected = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/reject`,
      admin.token,
      { version: 1, reason: '  Неполные данные регистрации  ' },
    );
    expect(rejected.status).toBe(200);
    expect((rejected.body as UserBody).data).toMatchObject({
      id: target.id,
      status: 'REJECTED',
      version: 2,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: target.id, action: 'user.rejected' },
    });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.changes).toMatchObject({
      status: { from: 'PENDING', to: 'REJECTED' },
      reason: 'Неполные данные регистрации',
      version: { from: 1, to: 2 },
    });
    expect(rejectedMails).toEqual([
      {
        to: 'reject-target@example.com',
        fullName: 'Курьер Отклоняемый',
        reason: 'Неполные данные регистрации',
      },
    ]);

    const repeated = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/reject`,
      admin.token,
      { version: 2, reason: 'Повтор' },
    );
    expect(repeated.status).toBe(409);
    expect(errorCode(repeated.body)).toBe('INVALID_STATE');

    const activeReject = await adminRequest(
      'post',
      `/api/admin/users/${active.id}/reject`,
      admin.token,
      { version: 1, reason: 'Нельзя' },
    );
    expect(activeReject.status).toBe(409);
    expect(errorCode(activeReject.body)).toBe('INVALID_STATE');
  });

  it('blocks ACTIVE user, revokes all sessions in transaction, and unblocks BLOCKED user', async () => {
    const admin = await createAdminWithToken('admin-block@example.com');
    const target = await createUser('block-target@example.com', {
      role: 'ORGANIZER',
      status: 'ACTIVE',
      fullName: 'Организатор Блокируемый',
    });
    const targetLogin = await login('block-target@example.com');
    expect(targetLogin.status).toBe(200);
    const targetAccess = authBody(targetLogin).data.accessToken;
    const targetRefresh = refreshTokenFromResponse(targetLogin);
    const pending = await createUser('block-pending@example.com', {
      role: 'ORGANIZER',
      status: 'PENDING',
    });

    const missingReason = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/block`,
      admin.token,
      { version: 1 },
    );
    expect(missingReason.status).toBe(400);
    expect(errorCode(missingReason.body)).toBe('VALIDATION_ERROR');

    const blocked = await adminRequest('post', `/api/admin/users/${target.id}/block`, admin.token, {
      version: 1,
      reason: ' Нарушение правил ',
    });
    expect(blocked.status).toBe(200);
    expect((blocked.body as UserBody).data).toMatchObject({
      id: target.id,
      status: 'BLOCKED',
      version: 2,
    });

    const sessions = await prisma.session.findMany({ where: { userId: target.id } });
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    expect(sessions.every((session) => session.revokedAt !== null)).toBe(true);
    expect(await prisma.session.count({ where: { userId: target.id, revokedAt: null } })).toBe(0);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: target.id, action: 'user.blocked' },
    });
    expect(audit.actorId).toBe(admin.id);
    expect(audit.changes).toMatchObject({
      status: { from: 'ACTIVE', to: 'BLOCKED' },
      reason: 'Нарушение правил',
      sessionsRevoked: sessions.length,
      version: { from: 1, to: 2 },
    });
    expect(blockedMails).toEqual([
      {
        to: 'block-target@example.com',
        fullName: 'Организатор Блокируемый',
        reason: 'Нарушение правил',
      },
    ]);

    const refreshAfterBlock = await refreshRequest(targetRefresh);
    expect([401, 403]).toContain(refreshAfterBlock.status);
    const meAfterBlock = await request(app.getHttpServer())
      .get('/api/users/me')
      .set('Authorization', `Bearer ${targetAccess}`);
    expect(meAfterBlock.status).toBe(403);
    expect(errorCode(meAfterBlock.body)).toBe('ACCOUNT_BLOCKED');
    const loginAfterBlock = await login('block-target@example.com');
    expect(loginAfterBlock.status).toBe(403);
    expect(errorCode(loginAfterBlock.body)).toBe('ACCOUNT_BLOCKED');

    const repeatedBlock = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/block`,
      admin.token,
      { version: 2, reason: 'Повтор' },
    );
    expect(repeatedBlock.status).toBe(409);
    expect(errorCode(repeatedBlock.body)).toBe('INVALID_STATE');

    const blockPending = await adminRequest(
      'post',
      `/api/admin/users/${pending.id}/block`,
      admin.token,
      { version: 1, reason: 'Нельзя' },
    );
    expect(blockPending.status).toBe(409);
    expect(errorCode(blockPending.body)).toBe('INVALID_STATE');

    const unblocked = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/unblock`,
      admin.token,
      { version: 2 },
    );
    expect(unblocked.status).toBe(200);
    expect((unblocked.body as UserBody).data).toMatchObject({
      id: target.id,
      status: 'ACTIVE',
      version: 3,
    });
    const unblockAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: target.id, action: 'user.unblocked' },
    });
    expect(unblockAudit.actorId).toBe(admin.id);
    expect(unblockAudit.changes).toMatchObject({
      status: { from: 'BLOCKED', to: 'ACTIVE' },
      version: { from: 2, to: 3 },
    });

    const repeatedUnblock = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/unblock`,
      admin.token,
      { version: 3 },
    );
    expect(repeatedUnblock.status).toBe(409);
    expect(errorCode(repeatedUnblock.body)).toBe('INVALID_STATE');

    const loginAfterUnblock = await login('block-target@example.com');
    expect(loginAfterUnblock.status).toBe(200);
  });

  it('prevents blocking the last active ADMIN and keeps the status unchanged', async () => {
    const first = await createAdminWithToken('admin-last-first@example.com');

    const blockSelfLast = await adminRequest(
      'post',
      `/api/admin/users/${first.id}/block`,
      first.token,
      { version: 1, reason: 'Попытка заблокировать последнего' },
    );
    expect(blockSelfLast.status).toBe(409);
    expect(errorCode(blockSelfLast.body)).toBe('INVALID_STATE');
    const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: first.id } });
    expect(unchanged).toMatchObject({ status: 'ACTIVE', version: 1 });
    expect(await prisma.auditLog.count({ where: { action: 'user.blocked' } })).toBe(0);

    const second = await createUser('admin-last-second@example.com', {
      role: 'ADMIN',
      status: 'ACTIVE',
      fullName: 'Второй Администратор',
    });
    const blockSecond = await adminRequest(
      'post',
      `/api/admin/users/${second.id}/block`,
      first.token,
      { version: 1, reason: 'Второй администратор больше не нужен' },
    );
    expect(blockSecond.status).toBe(200);
    expect((blockSecond.body as UserBody).data).toMatchObject({
      id: second.id,
      status: 'BLOCKED',
      version: 2,
    });

    const blockFirstNowLast = await adminRequest(
      'post',
      `/api/admin/users/${first.id}/block`,
      first.token,
      { version: 1, reason: 'Теперь я последний' },
    );
    expect(blockFirstNowLast.status).toBe(409);
    expect(errorCode(blockFirstNowLast.body)).toBe('INVALID_STATE');
    const stillActive = await prisma.user.findUniqueOrThrow({ where: { id: first.id } });
    expect(stillActive).toMatchObject({ status: 'ACTIVE', version: 1 });
    const activeAdmins = await prisma.user.count({
      where: { role: 'ADMIN', status: 'ACTIVE', deletedAt: null },
    });
    expect(activeAdmins).toBe(1);
  });

  it('filters audit list by entity, entityId, actorId, period and never leaks secrets', async () => {
    const admin = await createAdminWithToken('admin-audit@example.com');
    const target = await createUser('audit-target@example.com', {
      role: 'PURCHASER',
      status: 'PENDING',
      fullName: 'Пользователь Аудита',
    });
    const approved = await adminRequest(
      'post',
      `/api/admin/users/${target.id}/approve`,
      admin.token,
      { version: 1 },
    ).set('X-Request-Id', 'audit-approve-trace');
    expect(approved.status).toBe(200);

    const approveAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: target.id, action: 'user.approved' },
    });

    const byEntityAndId = await adminRequest(
      'get',
      `/api/admin/audit?entity=User&entityId=${target.id}`,
      admin.token,
    );
    expect(byEntityAndId.status).toBe(200);
    const listBody = byEntityAndId.body as {
      data: {
        id: string;
        actorId: string | null;
        entity: string;
        entityId: string;
        action: string;
        changes: Record<string, unknown>;
        createdAt: string;
        traceId: string;
      }[];
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(listBody.meta).toEqual({ page: 1, pageSize: 20, total: 1, totalPages: 1 });
    expect(listBody.data).toHaveLength(1);
    expect(Object.keys(listBody.data[0] ?? {}).sort()).toEqual([
      'action',
      'actorId',
      'changes',
      'createdAt',
      'entity',
      'entityId',
      'id',
      'traceId',
    ]);
    expect(listBody.data[0]).toMatchObject({
      id: approveAudit.id,
      actorId: admin.id,
      entity: 'User',
      entityId: target.id,
      action: 'user.approved',
      traceId: 'audit-approve-trace',
    });

    const exactFrom = approveAudit.createdAt.toISOString();
    const fromInclusive = await adminRequest(
      'get',
      `/api/admin/audit?entityId=${target.id}&from=${encodeURIComponent(exactFrom)}`,
      admin.token,
    );
    expect(fromInclusive.status).toBe(200);
    expect((fromInclusive.body as { data: unknown[] }).data).toHaveLength(1);

    const toExclusive = await adminRequest(
      'get',
      `/api/admin/audit?entityId=${target.id}&to=${encodeURIComponent(exactFrom)}`,
      admin.token,
    );
    expect(toExclusive.status).toBe(200);
    expect((toExclusive.body as { data: unknown[] }).data).toHaveLength(0);

    const window = await adminRequest(
      'get',
      `/api/admin/audit?entityId=${target.id}&from=${encodeURIComponent(
        new Date(approveAudit.createdAt.getTime() - 1000).toISOString(),
      )}&to=${encodeURIComponent(new Date(approveAudit.createdAt.getTime() + 1000).toISOString())}`,
      admin.token,
    );
    expect(window.status).toBe(200);
    expect((window.body as { data: unknown[] }).data).toHaveLength(1);

    const byActor = await adminRequest(
      'get',
      `/api/admin/audit?actorId=${admin.id}&sort=action&direction=asc&pageSize=1`,
      admin.token,
    );
    expect(byActor.status).toBe(200);
    const byActorBody = byActor.body as {
      data: { action: string }[];
      meta: { page: number; pageSize: number; total: number; totalPages: number };
    };
    expect(byActorBody.meta.pageSize).toBe(1);
    expect(byActorBody.meta.total).toBeGreaterThanOrEqual(2);
    expect(byActorBody.data).toHaveLength(1);
    expect(byActorBody.data[0]?.action).toBe('login');

    const allAudit = await adminRequest('get', '/api/admin/audit?pageSize=100', admin.token);
    expect(allAudit.status).toBe(200);
    const auditText = JSON.stringify(allAudit.body);
    expect(auditText).not.toContain(passwordHash);
    expect(auditText).not.toContain('$argon2id$');
    expect(auditText).not.toContain(admin.token);
    expect(auditText).not.toContain('passwordHash');
    expect(auditText).not.toContain('refreshHash');
    expect(auditText).not.toContain('tokenHash');

    const invalidSort = await adminRequest(
      'get',
      '/api/admin/audit?sort=passwordHash',
      admin.token,
    );
    expect(invalidSort.status).toBe(400);
    expect(errorCode(invalidSort.body)).toBe('VALIDATION_ERROR');

    const invalidFilters = [
      '/api/admin/audit?entityId=not-a-uuid',
      '/api/admin/audit?actorId=not-a-uuid',
      '/api/admin/audit?from=not-a-date',
      '/api/admin/audit?to=2026-99-99T99:99:99Z',
      '/api/admin/audit?page=0',
      '/api/admin/audit?pageSize=101',
      '/api/admin/audit?unknown=1',
    ];
    for (const path of invalidFilters) {
      const response = await adminRequest('get', path, admin.token);
      expect(response.status).toBe(400);
      expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    }
  });

  it('invites ADMIN with 30-minute RESET token, allows another ADMIN to invite, and activates after reset', async () => {
    const admin = await createAdminWithToken('admin-invite-first@example.com');
    await createUser('not-admin-invite@example.com');
    const organizerLogin = await login('not-admin-invite@example.com');
    expect(organizerLogin.status).toBe(200);
    const organizerToken = authBody(organizerLogin).data.accessToken;

    const forbiddenInvite = await adminRequest('post', '/api/admin/admins', organizerToken, {
      fullName: 'Нельзя Пригласить',
      email: 'forbidden-invite@example.com',
    });
    expect(forbiddenInvite.status).toBe(403);
    expect(errorCode(forbiddenInvite.body)).toBe('FORBIDDEN');

    const before = Date.now();
    const invited = await adminRequest('post', '/api/admin/admins', admin.token, {
      fullName: '  Ольга Приглашённая  ',
      email: '  INVITED-ADMIN@Example.COM ',
    });
    expect(invited.status).toBe(201);
    const created = (invited.body as UserBody).data;
    expect(created).toMatchObject({
      email: 'invited-admin@example.com',
      fullName: 'Ольга Приглашённая',
      role: 'ADMIN',
      status: 'PENDING',
      verifiedAt: null,
      version: 1,
      supplier: null,
    });
    expect(created).not.toHaveProperty('passwordHash');

    const dbUser = await prisma.user.findUniqueOrThrow({ where: { id: created.id } });
    expect(dbUser.role).toBe('ADMIN');
    expect(dbUser.status).toBe('PENDING');
    expect(dbUser.verifiedAt).toBeNull();
    expect(dbUser.passwordHash).not.toMatch(/^\$argon2id\$/);

    expect(inviteMails).toHaveLength(1);
    const mail = inviteMails[0];
    expect(mail).toMatchObject({
      to: 'invited-admin@example.com',
      fullName: 'Ольга Приглашённая',
    });
    const inviteToken = mail?.token ?? '';
    expect(inviteToken).not.toBe('');

    const tokenRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(inviteToken) },
    });
    expect(tokenRow.purpose).toBe('RESET');
    expect(tokenRow.userId).toBe(created.id);
    expect(tokenRow.usedAt).toBeNull();
    expect(tokenRow.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 29 * 60 * 1000);
    expect(tokenRow.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 31 * 60 * 1000);

    const inviteAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: created.id, action: 'admin.invited' },
    });
    expect(inviteAudit.actorId).toBe(admin.id);
    expect(inviteAudit.changes).toMatchObject({ role: 'ADMIN', status: 'PENDING' });
    expect(JSON.stringify(inviteAudit)).not.toContain(inviteToken);

    const duplicate = await adminRequest('post', '/api/admin/admins', admin.token, {
      fullName: 'Дубль',
      email: 'invited-admin@example.com',
    });
    expect(duplicate.status).toBe(409);
    expect(errorCode(duplicate.body)).toBe('EMAIL_TAKEN');
    expect(inviteMails).toHaveLength(1);
    expect(await prisma.user.count({ where: { email: 'invited-admin@example.com' } })).toBe(1);

    const loginBeforePassword = await login('invited-admin@example.com', ADMIN_PASSWORD);
    expect([401, 403]).toContain(loginBeforePassword.status);
    expect(errorCode(loginBeforePassword.body)).not.toBeUndefined();
    expect(await prisma.session.count({ where: { userId: created.id } })).toBe(0);

    const reset = await request(app.getHttpServer())
      .post('/api/auth/reset-password')
      .send({ token: inviteToken, newPassword: ADMIN_PASSWORD });
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ data: { ok: true } });

    const activated = await prisma.user.findUniqueOrThrow({ where: { id: created.id } });
    expect(activated.status).toBe('ACTIVE');
    expect(activated.verifiedAt).toBeInstanceOf(Date);
    expect(activated.passwordHash).toMatch(/^\$argon2id\$/);
    expect(activated.version).toBe(2);

    const acceptedAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: created.id, action: 'admin.invite-accepted' },
    });
    expect(acceptedAudit.actorId).toBe(created.id);
    expect(JSON.stringify(acceptedAudit)).not.toContain(ADMIN_PASSWORD);
    expect(JSON.stringify(acceptedAudit)).not.toContain(inviteToken);

    const newAdminLogin = await login('invited-admin@example.com', ADMIN_PASSWORD);
    expect(newAdminLogin.status).toBe(200);
    expect(authBody(newAdminLogin).data.user).toMatchObject({
      id: created.id,
      role: 'ADMIN',
      status: 'ACTIVE',
    });
    const newAdminToken = authBody(newAdminLogin).data.accessToken;

    const secondInvite = await adminRequest('post', '/api/admin/admins', newAdminToken, {
      fullName: 'Третий Администратор',
      email: 'third-admin@example.com',
    });
    expect(secondInvite.status).toBe(201);
    expect((secondInvite.body as UserBody).data).toMatchObject({
      role: 'ADMIN',
      status: 'PENDING',
      email: 'third-admin@example.com',
    });
    const secondInviteAudit = await prisma.auditLog.findFirstOrThrow({
      where: {
        entity: 'User',
        entityId: (secondInvite.body as UserBody).data.id,
        action: 'admin.invited',
      },
    });
    expect(secondInviteAudit.actorId).toBe(created.id);

    const auditResponse = await adminRequest(
      'get',
      `/api/admin/audit?entityId=${created.id}`,
      newAdminToken,
    );
    expect(auditResponse.status).toBe(200);
    const auditText = JSON.stringify(auditResponse.body);
    expect(auditText).toContain('admin.invited');
    expect(auditText).toContain('admin.invite-accepted');
    expect(auditText).not.toContain(inviteToken);
    expect(auditText).not.toContain(ADMIN_PASSWORD);
    expect(auditText).not.toContain('$argon2id$');
    expect(auditText).not.toContain('passwordHash');

    expect(inviteMails).toHaveLength(2);
  });
});
