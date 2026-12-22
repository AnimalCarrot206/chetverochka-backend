import { execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { Controller, Get, Req } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { APP_ENV, type AppEnv } from '../../src/config/env.js';
import type { AccountStatus, PrismaClient, Role } from '../../src/generated/prisma/client.js';
import type { AuthenticatedRequest } from '../../src/modules/auth/authenticated-request.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { sha256Hex } from '../../src/modules/auth/token-hash.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';

let env: AppEnv;

@Controller('test-protected')
class ProtectedProbeController {
  @Get()
  getCurrent(@Req() request: AuthenticatedRequest): {
    data: { userId: string; role: string; sid: string; requestId: string };
  } {
    if (request.user === undefined || request.requestId === undefined) {
      throw new Error('Protected probe requires an authenticated request');
    }
    return {
      data: {
        userId: request.user.id,
        role: request.user.role,
        sid: request.user.sid,
        requestId: request.requestId,
      },
    };
  }
}

interface AuthResponseBody {
  data: {
    accessToken: string;
    expiresIn: number;
    user: {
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
  };
}

interface CreatedUser {
  id: string;
  supplierId: string | null;
}

interface CreateUserOptions {
  phone?: string;
  deletedAt?: Date;
  supplier?: { name: string; pickupAddress: string };
}

interface RequestOptions {
  origin?: string | null;
  csrf?: string | null;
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

function refreshSetCookie(response: request.Response): string | undefined {
  return getSetCookies(response).find((cookie) => cookie.startsWith('refreshToken='));
}

function requireRefreshSetCookie(response: request.Response): string {
  const cookie = refreshSetCookie(response);
  if (cookie === undefined) {
    throw new Error('Expected refreshToken Set-Cookie header');
  }
  return cookie;
}

function refreshTokenFromResponse(response: request.Response): string {
  const setCookie = requireRefreshSetCookie(response);
  const pair = setCookie.split(';')[0] ?? '';
  const token = decodeURIComponent(pair.slice('refreshToken='.length));
  if (token === '') {
    throw new Error('Expected non-empty refreshToken cookie');
  }
  return token;
}

function cookieHeader(token: string): string {
  return `refreshToken=${encodeURIComponent(token)}`;
}

function assertRefreshCookie(setCookie: string): void {
  expect(setCookie).toContain('HttpOnly');
  expect(setCookie).toContain('SameSite=Strict');
  expect(setCookie).toContain('Path=/api/auth');
  expect(setCookie).toContain(`Max-Age=${process.env.REFRESH_TTL_SECONDS}`);
  expect(setCookie).not.toContain('Domain=');
  if (env.cookieSecure) {
    expect(setCookie).toContain('Secure');
  } else {
    expect(setCookie).not.toContain('Secure');
  }
}

function assertClearedCookie(response: request.Response): void {
  const setCookie = requireRefreshSetCookie(response);
  expect(setCookie).toContain('refreshToken=;');
  expect(setCookie).toContain('Max-Age=0');
  expect(setCookie).toContain('Path=/api/auth');
  expect(setCookie).toContain('HttpOnly');
  expect(setCookie).toContain('SameSite=Strict');
  expect(setCookie).not.toContain('Domain=');
  if (env.cookieSecure) {
    expect(setCookie).toContain('Secure');
  } else {
    expect(setCookie).not.toContain('Secure');
  }
}

function base64UrlJson(value: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

function signJwt(
  payload: Record<string, unknown>,
  options: { alg?: 'HS256' | 'HS384' } = {},
): string {
  const algorithm = options.alg ?? 'HS256';
  const header = base64UrlJson({ alg: algorithm, typ: 'JWT' });
  const body = base64UrlJson(payload);
  const signature = createHmac(algorithm === 'HS384' ? 'sha384' : 'sha256', env.jwtAccessSecret)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

function decodeJwt(token: string): {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
} {
  const [headerPart, payloadPart] = token.split('.');
  if (headerPart === undefined || payloadPart === undefined) {
    throw new Error('Malformed JWT');
  }
  return {
    header: JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >,
    payload: JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8')) as Record<
      string,
      unknown
    >,
  };
}

describe('Auth session, JWT guard, CSRF and login rate limit', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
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
        fullName: 'Тестовый Пользователь',
        ...(options.phone === undefined ? {} : { phone: options.phone }),
        role,
        status,
        verifiedAt: status === 'UNVERIFIED' ? null : new Date(),
        ...(options.deletedAt === undefined ? {} : { deletedAt: options.deletedAt }),
        ...(role === 'SUPPLIER'
          ? {
              supplier: {
                create: {
                  name: options.supplier?.name ?? 'Тестовый Поставщик',
                  pickupAddress:
                    options.supplier?.pickupAddress ?? 'г. Тестовск, ул. Складская, д. 1',
                },
              },
            }
          : {}),
      },
      select: { id: true, supplier: { select: { id: true } } },
    });
    return { id: created.id, supplierId: created.supplier?.id ?? null };
  }

  async function login(email: string, password: string = PASSWORD): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/login').send({ email, password });
  }

  function refreshRequest(token?: string, options: RequestOptions = {}): request.Test {
    let req = request(app.getHttpServer()).post('/api/auth/refresh');
    const origin = options.origin === undefined ? env.appOrigin : options.origin;
    if (origin !== null) {
      req = req.set('Origin', origin);
    }
    const csrf = options.csrf === undefined ? '1' : options.csrf;
    if (csrf !== null) {
      req = req.set('X-CSRF-Guard', csrf);
    }
    if (token !== undefined) {
      req = req.set('Cookie', cookieHeader(token));
    }
    return req;
  }

  function logoutRequest(token?: string, options: RequestOptions = {}): request.Test {
    let req = request(app.getHttpServer()).post('/api/auth/logout');
    const origin = options.origin === undefined ? env.appOrigin : options.origin;
    if (origin !== null) {
      req = req.set('Origin', origin);
    }
    const csrf = options.csrf === undefined ? '1' : options.csrf;
    if (csrf !== null) {
      req = req.set('X-CSRF-Guard', csrf);
    }
    if (token !== undefined) {
      req = req.set('Cookie', cookieHeader(token));
    }
    return req;
  }

  function probe(accessToken?: string): request.Test {
    let req = request(app.getHttpServer()).get('/api/test-protected');
    if (accessToken !== undefined) {
      req = req.set('Authorization', `Bearer ${accessToken}`);
    }
    return req;
  }

  beforeAll(async () => {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProtectedProbeController],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    prisma = createTestPrisma();
    env = app.get<AppEnv>(APP_ENV);
    passwordHash = await app.get(PasswordHasher).hash(PASSWORD);
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('completes login → refresh → logout with rotation, cookies, JWT claims, session and audit', async () => {
    const user = await createUser('cycle@example.com', 'SUPPLIER', 'ACTIVE', {
      phone: '+7 900 000-00-00',
      supplier: {
        name: 'Посуда и сервировка',
        pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
      },
    });

    const loginResponse = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Request-Id', 'login-trace-1')
      .send({ email: '  CYCLE@Example.COM ', password: PASSWORD });
    expect(loginResponse.status).toBe(200);
    const loginCookie = requireRefreshSetCookie(loginResponse);
    assertRefreshCookie(loginCookie);
    const refreshToken1 = refreshTokenFromResponse(loginResponse);

    const logged = authBody(loginResponse);
    expect(Object.keys(logged.data).sort()).toEqual(['accessToken', 'expiresIn', 'user']);
    expect(logged.data.expiresIn).toBe(env.accessTtlSeconds);
    expect(logged.data.user).toMatchObject({
      id: user.id,
      email: 'cycle@example.com',
      fullName: 'Тестовый Пользователь',
      phone: '+7 900 000-00-00',
      role: 'SUPPLIER',
      status: 'ACTIVE',
      version: 1,
      supplier: {
        id: user.supplierId,
        name: 'Посуда и сервировка',
        pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
        version: 1,
      },
    });
    expect(typeof logged.data.user.verifiedAt).toBe('string');
    expect(typeof logged.data.user.createdAt).toBe('string');
    expect(JSON.stringify(loginResponse.body)).not.toContain(refreshToken1);

    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('Expected login session');
    }
    expect(session.refreshHash).toBe(sha256Hex(refreshToken1));
    expect(session.refreshHash).not.toBe(refreshToken1);
    expect(session.revokedAt).toBeNull();
    expect(session.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + (env.refreshTtlSeconds - 60) * 1000,
    );

    const decodedLogin = decodeJwt(logged.data.accessToken);
    expect(decodedLogin.header).toMatchObject({ alg: 'HS256', typ: 'JWT' });
    expect(decodedLogin.payload).toMatchObject({
      sub: user.id,
      sid: session.id,
      role: 'SUPPLIER',
      iss: env.jwtIssuer,
      aud: env.jwtAudience,
    });
    const loginExp = decodedLogin.payload.exp;
    const loginIat = decodedLogin.payload.iat;
    expect(typeof loginExp).toBe('number');
    expect(typeof loginIat).toBe('number');
    expect((loginExp as number) - (loginIat as number)).toBe(env.accessTtlSeconds);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: 'User', entityId: user.id, action: 'login' },
    });
    expect(audit.actorId).toBe(user.id);
    expect(audit.traceId).toBe('login-trace-1');
    expect(audit.changes).toEqual({ role: 'SUPPLIER', status: 'ACTIVE' });
    const auditText = JSON.stringify(audit);
    expect(auditText).not.toContain(PASSWORD);
    expect(auditText).not.toContain(refreshToken1);
    expect(auditText).not.toContain(logged.data.accessToken);

    const probeAfterLogin = await probe(logged.data.accessToken).set(
      'X-Request-Id',
      'probe-trace-1',
    );
    expect(probeAfterLogin.status).toBe(200);
    expect(probeAfterLogin.body).toEqual({
      data: {
        userId: user.id,
        role: 'SUPPLIER',
        sid: session.id,
        requestId: 'probe-trace-1',
      },
    });

    const refreshResponse = await refreshRequest(refreshToken1);
    expect(refreshResponse.status).toBe(200);
    assertRefreshCookie(requireRefreshSetCookie(refreshResponse));
    const refreshToken2 = refreshTokenFromResponse(refreshResponse);
    expect(refreshToken2).not.toBe(refreshToken1);
    const refreshed = authBody(refreshResponse);
    expect(Object.keys(refreshed.data).sort()).toEqual(['accessToken', 'expiresIn', 'user']);
    expect(refreshed.data.expiresIn).toBe(env.accessTtlSeconds);
    expect(JSON.stringify(refreshResponse.body)).not.toContain(refreshToken2);
    const decodedRefresh = decodeJwt(refreshed.data.accessToken);
    expect(decodedRefresh.payload).toMatchObject({
      sub: user.id,
      sid: session.id,
      role: 'SUPPLIER',
      iss: env.jwtIssuer,
      aud: env.jwtAudience,
    });

    const rotated = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(rotated.refreshHash).toBe(sha256Hex(refreshToken2));
    expect(rotated.refreshHash).not.toBe(sha256Hex(refreshToken1));
    expect(rotated.revokedAt).toBeNull();

    const reuseOld = await refreshRequest(refreshToken1);
    expect(reuseOld.status).toBe(401);
    expect(errorCode(reuseOld.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(reuseOld);
    const afterReuse = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(afterReuse.refreshHash).toBe(sha256Hex(refreshToken2));

    const logout = await logoutRequest(refreshToken2);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ data: { ok: true } });
    assertClearedCookie(logout);
    const revoked = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
    expect(revoked.revokedAt).toBeInstanceOf(Date);

    const probeAfterLogout = await probe(refreshed.data.accessToken);
    expect(probeAfterLogout.status).toBe(401);
    expect(errorCode(probeAfterLogout.body)).toBe('SESSION_EXPIRED');

    const logoutAgain = await logoutRequest(refreshToken2);
    expect(logoutAgain.status).toBe(200);
    expect(logoutAgain.body).toEqual({ data: { ok: true } });
    assertClearedCookie(logoutAgain);

    const logoutWithoutCookie = await logoutRequest();
    expect(logoutWithoutCookie.status).toBe(200);
    expect(logoutWithoutCookie.body).toEqual({ data: { ok: true } });
    assertClearedCookie(logoutWithoutCookie);
  });

  it('enforces CSRF origin/header and empty body for refresh and logout', async () => {
    const user = await createUser('refresh-csrf@example.com');
    const loginResponse = await login('refresh-csrf@example.com');
    expect(loginResponse.status).toBe(200);
    const refreshToken = refreshTokenFromResponse(loginResponse);

    const invalidCsrfCases: RequestOptions[] = [
      { origin: null },
      { csrf: null },
      { origin: 'http://evil.example' },
      { origin: `${env.appOrigin}/` },
      { csrf: 'true' },
    ];
    for (const csrfOptions of invalidCsrfCases) {
      const response = await refreshRequest(refreshToken, csrfOptions);
      expect(response.status).toBe(403);
      expect(errorCode(response.body)).toBe('FORBIDDEN');
      expect(refreshSetCookie(response)).toBeUndefined();
    }

    const unchanged = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(unchanged.refreshHash).toBe(sha256Hex(refreshToken));
    expect(unchanged.revokedAt).toBeNull();

    const nonEmptyBody = await refreshRequest(refreshToken).send({
      refreshToken,
    });
    expect(nonEmptyBody.status).toBe(400);
    expect(errorCode(nonEmptyBody.body)).toBe('VALIDATION_ERROR');

    const bodyOnly = await refreshRequest().send({ refreshToken });
    expect(bodyOnly.status).toBe(400);
    expect(errorCode(bodyOnly.body)).toBe('VALIDATION_ERROR');

    const stillUnchanged = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(stillUnchanged.refreshHash).toBe(sha256Hex(refreshToken));
    expect(stillUnchanged.revokedAt).toBeNull();

    const logoutWrongOrigin = await logoutRequest(refreshToken, {
      origin: 'http://evil.example',
    });
    expect(logoutWrongOrigin.status).toBe(403);
    expect(errorCode(logoutWrongOrigin.body)).toBe('FORBIDDEN');

    const logoutWithoutCsrf = await logoutRequest(refreshToken, { csrf: null });
    expect(logoutWithoutCsrf.status).toBe(403);
    expect(errorCode(logoutWithoutCsrf.body)).toBe('FORBIDDEN');

    const logoutWithBody = await logoutRequest(refreshToken).send({ reason: 'test' });
    expect(logoutWithBody.status).toBe(400);
    expect(errorCode(logoutWithBody.body)).toBe('VALIDATION_ERROR');

    const notRevoked = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(notRevoked.revokedAt).toBeNull();

    const logout = await logoutRequest(refreshToken);
    expect(logout.status).toBe(200);
    expect(logout.body).toEqual({ data: { ok: true } });
    assertClearedCookie(logout);
    const revoked = await prisma.session.findFirstOrThrow({ where: { userId: user.id } });
    expect(revoked.revokedAt).toBeInstanceOf(Date);
  });

  it('returns uniform 401 for unknown email and wrong password and 403 for inactive statuses without session', async () => {
    const activeUser = await createUser('wrong-password@example.com');
    const missingUser = await login('missing-user@example.com', 'Wrong-Password-123');
    const wrongPassword = await login('wrong-password@example.com', 'Wrong-Password-123');

    for (const response of [missingUser, wrongPassword]) {
      expect(response.status).toBe(401);
      expect(errorCode(response.body)).toBe('UNAUTHENTICATED');
      expect(getSetCookies(response)).toHaveLength(0);
    }
    expect(errorMessage(missingUser.body)).toBe(errorMessage(wrongPassword.body));
    expect(errorMessage(missingUser.body)).toBe('Неверный email или пароль');

    const deletedUser = await createUser('deleted-login@example.com', 'ORGANIZER', 'ACTIVE', {
      deletedAt: new Date(),
    });
    const deletedLogin = await login('deleted-login@example.com');
    expect(deletedLogin.status).toBe(401);
    expect(errorCode(deletedLogin.body)).toBe('UNAUTHENTICATED');
    expect(errorMessage(deletedLogin.body)).toBe(errorMessage(missingUser.body));
    expect(getSetCookies(deletedLogin)).toHaveLength(0);

    expect(await prisma.session.count({ where: { userId: activeUser.id } })).toBe(0);
    expect(await prisma.session.count({ where: { userId: deletedUser.id } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'login' } })).toBe(0);

    const inactiveCases: { status: AccountStatus; code: string; email: string }[] = [
      { status: 'UNVERIFIED', code: 'EMAIL_UNVERIFIED', email: 'status-unverified@example.com' },
      { status: 'PENDING', code: 'ACCOUNT_PENDING', email: 'status-pending@example.com' },
      { status: 'REJECTED', code: 'FORBIDDEN', email: 'status-rejected@example.com' },
      { status: 'BLOCKED', code: 'ACCOUNT_BLOCKED', email: 'status-blocked@example.com' },
    ];
    for (const item of inactiveCases) {
      const user = await createUser(item.email, 'ORGANIZER', item.status);
      const response = await login(item.email);
      expect(response.status).toBe(403);
      expect(errorCode(response.body)).toBe(item.code);
      expect(getSetCookies(response)).toHaveLength(0);
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    }
    expect(await prisma.session.count()).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: 'login' } })).toBe(0);
  });

  it('clears cookie and returns 401 for missing, unknown, expired and revoked refresh tokens', async () => {
    const missingCookie = await refreshRequest();
    expect(missingCookie.status).toBe(401);
    expect(errorCode(missingCookie.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(missingCookie);

    const unknownToken = await refreshRequest('unknown-refresh-token');
    expect(unknownToken.status).toBe(401);
    expect(errorCode(unknownToken.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(unknownToken);

    const expiredUser = await createUser('expired-session@example.com');
    const expiredLogin = await login('expired-session@example.com');
    expect(expiredLogin.status).toBe(200);
    const expiredToken = refreshTokenFromResponse(expiredLogin);
    const expiredSession = await prisma.session.findFirstOrThrow({
      where: { userId: expiredUser.id },
    });
    await prisma.session.update({
      where: { id: expiredSession.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expiredResponse = await refreshRequest(expiredToken);
    expect(expiredResponse.status).toBe(401);
    expect(errorCode(expiredResponse.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(expiredResponse);
    const expiredAfter = await prisma.session.findUniqueOrThrow({
      where: { id: expiredSession.id },
    });
    expect(expiredAfter.revokedAt).toBeNull();

    const revokedUser = await createUser('revoked-session@example.com');
    const revokedLogin = await login('revoked-session@example.com');
    expect(revokedLogin.status).toBe(200);
    const revokedToken = refreshTokenFromResponse(revokedLogin);
    const revokedSession = await prisma.session.findFirstOrThrow({
      where: { userId: revokedUser.id },
    });
    await prisma.session.update({
      where: { id: revokedSession.id },
      data: { revokedAt: new Date() },
    });
    const revokedResponse = await refreshRequest(revokedToken);
    expect(revokedResponse.status).toBe(401);
    expect(errorCode(revokedResponse.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(revokedResponse);
  });

  it('rechecks user status on refresh, revokes session and returns mapped 403', async () => {
    const cases: { status: AccountStatus; code: string; email: string }[] = [
      { status: 'BLOCKED', code: 'ACCOUNT_BLOCKED', email: 'refresh-blocked@example.com' },
      { status: 'PENDING', code: 'ACCOUNT_PENDING', email: 'refresh-pending@example.com' },
      { status: 'REJECTED', code: 'FORBIDDEN', email: 'refresh-rejected@example.com' },
    ];

    for (const item of cases) {
      const user = await createUser(item.email);
      const loginResponse = await login(item.email);
      expect(loginResponse.status).toBe(200);
      const token = refreshTokenFromResponse(loginResponse);
      await prisma.user.update({
        where: { id: user.id },
        data: { status: item.status },
      });

      const response = await refreshRequest(token);
      expect(response.status).toBe(403);
      expect(errorCode(response.body)).toBe(item.code);
      assertClearedCookie(response);

      const session = await prisma.session.findFirstOrThrow({
        where: { userId: user.id },
      });
      expect(session.revokedAt).toBeInstanceOf(Date);
    }
  });

  it('allows exactly one success for parallel refresh requests with the same token', async () => {
    const user = await createUser('parallel-refresh@example.com');
    const loginResponse = await login('parallel-refresh@example.com');
    expect(loginResponse.status).toBe(200);
    const oldToken = refreshTokenFromResponse(loginResponse);

    const [first, second] = await Promise.all([refreshRequest(oldToken), refreshRequest(oldToken)]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 401]);

    const success = first.status === 200 ? first : second;
    const failure = first.status === 200 ? second : first;
    expect(failure.status).toBe(401);
    expect(errorCode(failure.body)).toBe('SESSION_EXPIRED');
    assertClearedCookie(failure);

    const newToken = refreshTokenFromResponse(success);
    expect(newToken).not.toBe(oldToken);
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(1);
    const session = sessions[0];
    if (session === undefined) {
      throw new Error('Expected parallel refresh session');
    }
    expect(session.refreshHash).toBe(sha256Hex(newToken));
    expect(session.revokedAt).toBeNull();
  });

  it('protects routes with the global JWT guard, validates claims/alg and uses DB role/status', async () => {
    const user = await createUser('guard-user@example.com', 'ORGANIZER', 'ACTIVE');
    const loginResponse = await login('guard-user@example.com');
    expect(loginResponse.status).toBe(200);
    const logged = authBody(loginResponse);
    const accessToken = logged.data.accessToken;
    const decoded = decodeJwt(accessToken);
    const sid = decoded.payload.sid;
    if (typeof sid !== 'string') {
      throw new Error('Expected sid claim in access token');
    }

    const noToken = await probe();
    expect(noToken.status).toBe(401);
    expect(errorCode(noToken.body)).toBe('UNAUTHENTICATED');

    const invalidToken = await probe('invalid-jwt-value');
    expect(invalidToken.status).toBe(401);
    expect(errorCode(invalidToken.body)).toBe('UNAUTHENTICATED');

    const allowed = await probe(accessToken).set('X-Request-Id', 'guard-trace-1');
    expect(allowed.status).toBe(200);
    expect(allowed.body).toEqual({
      data: {
        userId: user.id,
        role: 'ORGANIZER',
        sid,
        requestId: 'guard-trace-1',
      },
    });

    await prisma.user.update({
      where: { id: user.id },
      data: { role: 'PURCHASER' },
    });
    const roleFromDb = await probe(accessToken);
    expect(roleFromDb.status).toBe(200);
    expect(roleFromDb.body).toMatchObject({
      data: { userId: user.id, role: 'PURCHASER', sid },
    });

    const nowSeconds = Math.floor(Date.now() / 1000);
    const baseClaims = {
      sub: user.id,
      sid,
      role: 'PURCHASER',
      iat: nowSeconds,
      exp: nowSeconds + env.accessTtlSeconds,
    };

    const wrongAudience = signJwt({
      ...baseClaims,
      iss: env.jwtIssuer,
      aud: 'other-audience',
    });
    const wrongAudienceResponse = await probe(wrongAudience);
    expect(wrongAudienceResponse.status).toBe(401);
    expect(errorCode(wrongAudienceResponse.body)).toBe('UNAUTHENTICATED');

    const wrongIssuer = signJwt({
      ...baseClaims,
      iss: 'other-issuer',
      aud: env.jwtAudience,
    });
    const wrongIssuerResponse = await probe(wrongIssuer);
    expect(wrongIssuerResponse.status).toBe(401);
    expect(errorCode(wrongIssuerResponse.body)).toBe('UNAUTHENTICATED');

    const foreignAlgorithm = signJwt(
      {
        ...baseClaims,
        iss: env.jwtIssuer,
        aud: env.jwtAudience,
      },
      { alg: 'HS384' },
    );
    const foreignAlgorithmResponse = await probe(foreignAlgorithm);
    expect(foreignAlgorithmResponse.status).toBe(401);
    expect(errorCode(foreignAlgorithmResponse.body)).toBe('UNAUTHENTICATED');

    const expiredAccess = signJwt({
      ...baseClaims,
      exp: nowSeconds - 10,
      iss: env.jwtIssuer,
      aud: env.jwtAudience,
    });
    const expiredAccessResponse = await probe(expiredAccess);
    expect(expiredAccessResponse.status).toBe(401);
    expect(errorCode(expiredAccessResponse.body)).toBe('SESSION_EXPIRED');

    await prisma.user.update({
      where: { id: user.id },
      data: { status: 'BLOCKED' },
    });
    const blockedProbe = await probe(accessToken);
    expect(blockedProbe.status).toBe(403);
    expect(errorCode(blockedProbe.body)).toBe('ACCOUNT_BLOCKED');
  });

  it('limits login to 10 attempts per 60 seconds per IP and normalized email while health polling stays open', async () => {
    const email = 'login-limit@example.com';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const response = await login(email, 'Wrong-Password-123');
      expect(response.status).toBe(401);
    }

    const limited = await login(email, 'Wrong-Password-123');
    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe('RATE_LIMITED');
    const retryAfter = Number(limited.headers['retry-after']);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);

    const normalizedVariant = await login('  LOGIN-LIMIT@Example.COM ', 'Wrong-Password-123');
    expect(normalizedVariant.status).toBe(429);
    expect(errorCode(normalizedVariant.body)).toBe('RATE_LIMITED');

    const differentIp = await request(app.getHttpServer())
      .post('/api/auth/login')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ email, password: 'Wrong-Password-123' });
    expect(differentIp.status).toBe(401);

    const differentEmail = await login('login-limit-other@example.com', 'Wrong-Password-123');
    expect(differentEmail.status).toBe(401);

    for (let poll = 0; poll < 15; poll += 1) {
      const health = await request(app.getHttpServer()).get('/api/health/live');
      expect(health.status).toBe(200);
    }
  });
});
