import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { AccountStatus, PrismaClient, Role } from '../../src/generated/prisma/client.js';
import type { VerificationMailParams } from '../../src/infrastructure/mail/mailer.service.js';
import { MailerService } from '../../src/infrastructure/mail/mailer.service.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { sha256Hex } from '../../src/modules/auth/token-hash.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';
const NEW_PASSWORD = 'New-Correct-Horse-2';
const APP_ORIGIN = 'http://localhost:8080';

function errorCode(body: unknown): unknown {
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const error = (body as Record<string, unknown>).error;
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  return (error as Record<string, unknown>).code;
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

describe('Auth password reset and invited ADMIN activation', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let resetMails: VerificationMailParams[] = [];

  function latestResetToken(): string {
    const last = resetMails[resetMails.length - 1];
    if (last === undefined) {
      throw new Error('Expected a password reset email to be sent');
    }
    return last.token;
  }

  async function createUser(
    email: string,
    options: {
      role?: Role;
      status?: AccountStatus;
      verifiedAt?: Date | null;
    } = {},
  ): Promise<{ id: string }> {
    return prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: 'Тестовый пользователь',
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

  async function forgot(email: string): Promise<request.Response> {
    return request(app.getHttpServer())
      .post('/api/auth/forgot-password')
      .send({ email });
  }

  async function reset(token: string, newPassword: string = NEW_PASSWORD): Promise<request.Response> {
    return request(app.getHttpServer())
      .post('/api/auth/reset-password')
      .send({ token, newPassword });
  }

  async function login(email: string, password: string = PASSWORD): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/login').send({ email, password });
  }

  function refreshRequest(token: string): request.Test {
    return request(app.getHttpServer())
      .post('/api/auth/refresh')
      .set('Origin', APP_ORIGIN)
      .set('X-CSRF-Guard', '1')
      .set('Cookie', `refreshToken=${encodeURIComponent(token)}`);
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
    mailer.sendPasswordResetEmail = (params) => {
      resetMails.push(params);
      return Promise.resolve(true);
    };
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    resetMails = [];
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('returns 202 without records or email for an unknown address on forgot', async () => {
    const response = await forgot('  Unknown@Example.COM ');
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ data: { ok: true } });
    expect(await prisma.actionToken.count()).toBe(0);
    expect(await prisma.auditLog.count()).toBe(0);
    expect(resetMails).toHaveLength(0);
  });

  it('issues a 30 minute RESET token for an existing active user and reissues it on repeat', async () => {
    const user = await createUser('forgot-repeat@example.com');
    const before = Date.now();
    const first = await forgot('  FORGOT-REPEAT@Example.COM ');
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ data: { ok: true } });
    expect(resetMails).toHaveLength(1);
    expect(resetMails[0]).toMatchObject({
      to: 'forgot-repeat@example.com',
      fullName: 'Тестовый пользователь',
    });
    const firstToken = latestResetToken();
    const firstRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(firstToken) },
    });
    expect(firstRow.purpose).toBe('RESET');
    expect(firstRow.usedAt).toBeNull();
    expect(firstRow.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 29 * 60 * 1000);
    expect(firstRow.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 31 * 60 * 1000);

    const second = await forgot('forgot-repeat@example.com');
    expect(second.status).toBe(202);
    expect(resetMails).toHaveLength(2);
    const secondToken = latestResetToken();
    expect(secondToken).not.toBe(firstToken);

    const oldRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(firstToken) },
    });
    expect(oldRow.usedAt).toBeInstanceOf(Date);
    const oldReset = await reset(firstToken);
    expect(oldReset.status).toBe(400);
    expect(errorCode(oldReset.body)).toBe('VALIDATION_ERROR');

    const newReset = await reset(secondToken);
    expect(newReset.status).toBe(200);
    expect(newReset.body).toEqual({ data: { ok: true } });
    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.passwordHash).toMatch(/^\$argon2id\$/);
    expect(updated.passwordHash).not.toBe(passwordHash);
  });

  it('resets password, revokes all sessions and remaining RESET tokens, rejects reuse and changes login credentials', async () => {
    const user = await createUser('reset-flow@example.com');
    const loginResponse = await login('reset-flow@example.com');
    expect(loginResponse.status).toBe(200);
    const oldRefresh = refreshTokenFromResponse(loginResponse);

    expect((await forgot('reset-flow@example.com')).status).toBe(202);
    const token = latestResetToken();
    const otherToken = 'other-reset-token-value';
    await prisma.actionToken.create({
      data: {
        userId: user.id,
        purpose: 'RESET',
        tokenHash: sha256Hex(otherToken),
        expiresAt: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    const response = await reset(token);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { ok: true } });

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.passwordHash).toMatch(/^\$argon2id\$/);
    expect(updated.passwordHash).not.toBe(passwordHash);
    expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
    const otherRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(otherToken) },
    });
    expect(otherRow.usedAt).toBeInstanceOf(Date);
    const usedRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(token) },
    });
    expect(usedRow.usedAt).toBeInstanceOf(Date);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: user.id, action: 'password.reset' },
    });
    const auditText = JSON.stringify(audit);
    expect(audit.actorId).toBe(user.id);
    expect(auditText).not.toContain(NEW_PASSWORD);
    expect(auditText).not.toContain(token);

    const reuse = await reset(token);
    expect(reuse.status).toBe(400);
    expect(errorCode(reuse.body)).toBe('VALIDATION_ERROR');

    const oldLogin = await login('reset-flow@example.com');
    expect(oldLogin.status).toBe(401);
    expect(errorCode(oldLogin.body)).toBe('UNAUTHENTICATED');
    const newLogin = await login('reset-flow@example.com', NEW_PASSWORD);
    expect(newLogin.status).toBe(200);
    const newRefresh = refreshTokenFromResponse(newLogin);
    expect(newRefresh).not.toBe(oldRefresh);
  });

  it('covers T28 together with refresh rotation: old refresh is invalid and the reset link stops working', async () => {
    const user = await createUser('t28-reset@example.com');
    const loginResponse = await login('t28-reset@example.com');
    expect(loginResponse.status).toBe(200);
    const refreshToken1 = refreshTokenFromResponse(loginResponse);

    const firstRefresh = await refreshRequest(refreshToken1);
    expect(firstRefresh.status).toBe(200);
    const refreshToken2 = refreshTokenFromResponse(firstRefresh);
    expect(refreshToken2).not.toBe(refreshToken1);

    const oldRefresh = await refreshRequest(refreshToken1);
    expect(oldRefresh.status).toBe(401);
    expect(errorCode(oldRefresh.body)).toBe('SESSION_EXPIRED');
    const secondRefresh = await refreshRequest(refreshToken2);
    expect(secondRefresh.status).toBe(200);
    const refreshToken3 = refreshTokenFromResponse(secondRefresh);

    expect((await forgot('t28-reset@example.com')).status).toBe(202);
    const resetToken = latestResetToken();
    expect((await reset(resetToken)).status).toBe(200);

    const afterResetRefresh = await refreshRequest(refreshToken3);
    expect(afterResetRefresh.status).toBe(401);
    expect(errorCode(afterResetRefresh.body)).toBe('SESSION_EXPIRED');
    expect(
      await prisma.session.count({ where: { userId: user.id, revokedAt: null } }),
    ).toBe(0);

    const repeatedReset = await reset(resetToken);
    expect(repeatedReset.status).toBe(400);
    expect(errorCode(repeatedReset.body)).toBe('VALIDATION_ERROR');

    const refreshedLogin = await login('t28-reset@example.com', NEW_PASSWORD);
    expect(refreshedLogin.status).toBe(200);
  });

  it('limits forgot to 3 requests per 15 minutes per IP and email with Retry-After', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await forgot('forgot-limit@example.com');
      expect(response.status).toBe(202);
    }
    const limited = await forgot('  FORGOT-LIMIT@Example.COM ');
    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe('RATE_LIMITED');
    const retryAfter = Number(limited.headers['retry-after']);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);

    const anotherEmail = await forgot('forgot-limit-other@example.com');
    expect(anotherEmail.status).toBe(202);
  });

  it('does not activate PENDING, UNVERIFIED, REJECTED or BLOCKED users and keeps their password', async () => {
    const cases: AccountStatus[] = ['PENDING', 'UNVERIFIED', 'REJECTED', 'BLOCKED'];
    for (const status of cases) {
      const email = `reset-${status.toLowerCase()}@example.com`;
      const user = await createUser(email, {
        status,
        verifiedAt: status === 'UNVERIFIED' ? null : new Date(),
      });
      let token: string;
      if (status === 'BLOCKED') {
        const mailCountBefore = resetMails.length;
        const response = await forgot(email);
        expect(response.status).toBe(202);
        expect(resetMails).toHaveLength(mailCountBefore);
        expect(await prisma.actionToken.count({ where: { userId: user.id } })).toBe(0);
        token = `blocked-reset-token-${status}`;
        await prisma.actionToken.create({
          data: {
            userId: user.id,
            purpose: 'RESET',
            tokenHash: sha256Hex(token),
            expiresAt: new Date(Date.now() + 30 * 60 * 1000),
          },
        });
      } else {
        expect((await forgot(email)).status).toBe(202);
        token = latestResetToken();
      }

      const response = await reset(token);
      expect(response.status).toBe(403);
      expect(errorCode(response.body)).toBe('FORBIDDEN');
      const unchanged = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
      expect(unchanged.status).toBe(status);
      expect(unchanged.passwordHash).toBe(passwordHash);
      expect(await prisma.session.count({ where: { userId: user.id } })).toBe(0);
    }
  });

  it('activates an invited ADMIN, verifies email, writes admin.invite-accepted audit and allows login', async () => {
    const user = await createUser('invited-admin@example.com', {
      role: 'ADMIN',
      status: 'UNVERIFIED',
      verifiedAt: null,
    });
    expect((await forgot('invited-admin@example.com')).status).toBe(202);
    const token = latestResetToken();

    const before = Date.now();
    const response = await reset(token);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { ok: true } });

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.status).toBe('ACTIVE');
    expect(updated.verifiedAt).toBeInstanceOf(Date);
    expect(updated.verifiedAt?.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(updated.verifiedAt?.getTime()).toBeLessThanOrEqual(Date.now() + 1000);
    expect(updated.passwordHash).toMatch(/^\$argon2id\$/);
    expect(updated.passwordHash).not.toBe(passwordHash);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: user.id, action: 'admin.invite-accepted' },
    });
    expect(audit.actorId).toBe(user.id);
    expect(audit.entity).toBe('User');
    expect(JSON.stringify(audit)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(audit)).not.toContain(token);

    const loginResponse = await login('invited-admin@example.com', NEW_PASSWORD);
    expect(loginResponse.status).toBe(200);
    expect((loginResponse.body as { data: { user: { role: string; status: string } } }).data.user)
      .toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
  });
});
