import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import {
  MailerService,
  type AdminPrivilegedVerifiedMailParams,
  type VerificationMailParams,
} from '../../src/infrastructure/mail/mailer.service.js';
import { RegistrationRole } from '../../src/modules/auth/registration-role.js';
import { sha256Hex } from '../../src/modules/auth/token-hash.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';

function registerBody(
  role: string,
  email: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    email,
    password: PASSWORD,
    fullName: 'Тестовый Пользователь',
    role,
    ...extra,
  };
}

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

describe('Auth registration, verification and resend', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let verificationMails: VerificationMailParams[] = [];
  let adminMails: AdminPrivilegedVerifiedMailParams[] = [];
  let failNextVerification = false;

  function latestVerification(): VerificationMailParams {
    const last = verificationMails[verificationMails.length - 1];
    if (last === undefined) {
      throw new Error('Expected a verification email to be sent');
    }
    return last;
  }

  function latestAdminNotifications(): AdminPrivilegedVerifiedMailParams[] {
    return adminMails;
  }

  async function register(
    role: string,
    email: string,
    extra: Record<string, unknown> = {},
  ): Promise<request.Response> {
    return request(app.getHttpServer())
      .post('/api/auth/register')
      .send(registerBody(role, email, extra));
  }

  async function verify(token: string): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/verify').send({ token });
  }

  async function resend(email: string): Promise<request.Response> {
    return request(app.getHttpServer()).post('/api/auth/resend').send({ email });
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
    const mailer = app.get(MailerService);
    mailer.sendVerificationEmail = (params) => {
      if (failNextVerification) {
        failNextVerification = false;
        return Promise.reject(new Error('SMTP unavailable'));
      }
      verificationMails.push(params);
      return Promise.resolve(true);
    };
    mailer.sendAdminPrivilegedVerifiedEmail = (params) => {
      adminMails.push(params);
      return Promise.resolve(true);
    };
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    verificationMails = [];
    adminMails = [];
    failNextVerification = false;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('registers all four public roles with normalized email, token, audit and without session', async () => {
    const cases: {
      role: RegistrationRole;
      email: string;
      normalizedEmail: string;
      extra: Record<string, unknown>;
    }[] = [
      {
        role: RegistrationRole.ORGANIZER,
        email: '  Organizer@Example.COM ',
        normalizedEmail: 'organizer@example.com',
        extra: {},
      },
      {
        role: RegistrationRole.PURCHASER,
        email: 'purchaser@example.com',
        normalizedEmail: 'purchaser@example.com',
        extra: { phone: ' +7 900 000-00-01 ' },
      },
      {
        role: RegistrationRole.SUPPLIER,
        email: 'supplier@example.com',
        normalizedEmail: 'supplier@example.com',
        extra: {
          supplierName: ' Посуда и сервировка ',
          pickupAddress: ' г. Тестовск, ул. Складская, д. 1 ',
        },
      },
      {
        role: RegistrationRole.COURIER,
        email: 'courier@example.com',
        normalizedEmail: 'courier@example.com',
        extra: {},
      },
    ];

    for (const item of cases) {
      verificationMails = [];
      const response = await register(item.role, item.email, item.extra);
      expect(response.status).toBe(201);
      const body = response.body as { data: { id: string; status: string } };
      expect(body.data.status).toBe('UNVERIFIED');
      expect(body.data.id).toMatch(/^[0-9a-f-]{36}$/);

      const user = await prisma.user.findUnique({ where: { id: body.data.id } });
      expect(user).toMatchObject({
        email: item.normalizedEmail,
        role: item.role,
        status: 'UNVERIFIED',
      });
      expect(user?.passwordHash).not.toBe(PASSWORD);
      expect(user?.passwordHash).toMatch(/^\$argon2id\$/);
      expect(user?.verifiedAt).toBeNull();
      if (item.role === RegistrationRole.PURCHASER) {
        expect(user?.phone).toBe('+7 900 000-00-01');
      }

      const mail = latestVerification();
      expect(mail.to).toBe(item.normalizedEmail);
      expect(mail.fullName).toBe('Тестовый Пользователь');
      const tokens = await prisma.actionToken.findMany({ where: { userId: body.data.id } });
      expect(tokens).toHaveLength(1);
      expect(tokens[0]?.purpose).toBe('VERIFY');
      expect(tokens[0]?.tokenHash).toBe(sha256Hex(mail.token));
      expect(tokens[0]?.tokenHash).not.toBe(mail.token);
      expect(tokens[0]?.usedAt).toBeNull();

      const supplier = await prisma.supplier.findUnique({ where: { userId: body.data.id } });
      if (item.role === RegistrationRole.SUPPLIER) {
        expect(supplier).toMatchObject({
          name: 'Посуда и сервировка',
          pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
        });
      } else {
        expect(supplier).toBeNull();
      }

      const audit = await prisma.auditLog.findFirst({
        where: { entity: 'User', entityId: body.data.id, action: 'registered' },
      });
      expect(audit?.actorId).toBe(body.data.id);
      expect(audit?.changes).toMatchObject({ role: item.role, status: 'UNVERIFIED' });
      expect(await prisma.session.count({ where: { userId: body.data.id } })).toBe(0);
    }
  });

  it('rejects ADMIN registration with 400 VALIDATION_ERROR and creates no user (T03)', async () => {
    const response = await register('ADMIN', 'admin-self@example.com');
    expect(response.status).toBe(400);
    expect(errorCode(response.body)).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.actionToken.count()).toBe(0);
    expect(verificationMails).toHaveLength(0);
  });

  it('rejects unknown fields and incomplete SUPPLIER data without creating records', async () => {
    const extraResponse = await request(app.getHttpServer())
      .post('/api/auth/register')
      .send({ ...registerBody('ORGANIZER', 'extra@example.com'), admin: true });
    expect(extraResponse.status).toBe(400);
    expect(errorCode(extraResponse.body)).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count()).toBe(0);

    const missingSupplier = await register('SUPPLIER', 'supplier-missing@example.com');
    expect(missingSupplier.status).toBe(400);
    expect(errorCode(missingSupplier.body)).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.supplier.count()).toBe(0);

    const partialSupplier = await register('SUPPLIER', 'supplier-partial@example.com', {
      supplierName: 'Только название',
    });
    expect(partialSupplier.status).toBe(400);
    expect(errorCode(partialSupplier.body)).toBe('VALIDATION_ERROR');
    expect(await prisma.user.count()).toBe(0);
    expect(await prisma.supplier.count()).toBe(0);
  });

  it('returns 409 EMAIL_TAKEN for duplicate email regardless of case and spaces', async () => {
    const first = await register('ORGANIZER', 'duplicate@example.com');
    expect(first.status).toBe(201);

    const duplicate = await register('COURIER', '  DUPLICATE@Example.com ');
    expect(duplicate.status).toBe(409);
    expect(errorCode(duplicate.body)).toBe('EMAIL_TAKEN');
    expect(await prisma.user.count()).toBe(1);
    expect(verificationMails).toHaveLength(1);
  });

  it('verifies ORGANIZER to ACTIVE without issuing session and rejects token reuse', async () => {
    const registered = await register('ORGANIZER', 'organizer-verify@example.com');
    expect(registered.status).toBe(201);
    const userId = (registered.body as { data: { id: string } }).data.id;
    const token = latestVerification().token;

    const response = await verify(token);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { status: 'ACTIVE' } });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.status).toBe('ACTIVE');
    expect(user.verifiedAt).toBeInstanceOf(Date);
    expect(user.version).toBe(2);

    const tokenRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(token) },
    });
    expect(tokenRow.usedAt).toBeInstanceOf(Date);

    const audit = await prisma.auditLog.findFirst({
      where: { entity: 'User', entityId: userId, action: 'email.verified' },
    });
    expect(audit?.actorId).toBe(userId);
    expect(audit?.changes).toMatchObject({
      status: { from: 'UNVERIFIED', to: 'ACTIVE' },
      role: 'ORGANIZER',
    });
    expect(adminMails).toHaveLength(0);
    expect(await prisma.session.count({ where: { userId } })).toBe(0);

    const reuse = await verify(token);
    expect(reuse.status).toBe(400);
    expect(errorCode(reuse.body)).toBe('VALIDATION_ERROR');
    const afterReuse = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(afterReuse.status).toBe('ACTIVE');
  });

  it('verifies SUPPLIER to PENDING, keeps Supplier and notifies active administrators only', async () => {
    await prisma.user.create({
      data: {
        email: 'active-admin@example.com',
        passwordHash: '$argon2id$not-used-in-test',
        fullName: 'Активный Администратор',
        role: 'ADMIN',
        status: 'ACTIVE',
        verifiedAt: new Date(),
      },
    });
    await prisma.user.create({
      data: {
        email: 'pending-admin@example.com',
        passwordHash: '$argon2id$not-used-in-test',
        fullName: 'Ожидающий Администратор',
        role: 'ADMIN',
        status: 'PENDING',
      },
    });

    const registered = await register('SUPPLIER', 'supplier-verify@example.com', {
      supplierName: 'Декор и оформление',
      pickupAddress: 'г. Тестовск, ул. Мастеровая, д. 2',
    });
    expect(registered.status).toBe(201);
    const userId = (registered.body as { data: { id: string } }).data.id;
    const token = latestVerification().token;

    const response = await verify(token);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ data: { status: 'PENDING' } });

    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.status).toBe('PENDING');
    expect(user.verifiedAt).toBeInstanceOf(Date);
    expect(await prisma.supplier.findUnique({ where: { userId } })).toMatchObject({
      name: 'Декор и оформление',
      pickupAddress: 'г. Тестовск, ул. Мастеровая, д. 2',
    });
    expect(await prisma.session.count({ where: { userId } })).toBe(0);

    const audit = await prisma.auditLog.findFirst({
      where: { entity: 'User', entityId: userId, action: 'email.verified' },
    });
    expect(audit?.changes).toMatchObject({
      status: { from: 'UNVERIFIED', to: 'PENDING' },
      role: 'SUPPLIER',
      adminNotification: { recipients: 1 },
    });

    const notifications = latestAdminNotifications();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      to: 'active-admin@example.com',
      adminFullName: 'Активный Администратор',
      applicantRole: 'SUPPLIER',
    });
  });

  it('moves PURCHASER and COURIER to PENDING after verification', async () => {
    for (const role of [RegistrationRole.PURCHASER, RegistrationRole.COURIER]) {
      const email = `${role.toLowerCase()}-verify@example.com`;
      const registered = await register(role, email);
      expect(registered.status).toBe(201);
      const userId = (registered.body as { data: { id: string } }).data.id;
      const token = latestVerification().token;
      const response = await verify(token);
      expect(response.status).toBe(200);
      expect(response.body).toEqual({ data: { status: 'PENDING' } });
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
      expect(user.status).toBe('PENDING');
      expect(await prisma.session.count({ where: { userId } })).toBe(0);
    }
  });

  it('rejects unknown, expired and used VERIFY tokens with a generic 400', async () => {
    const unknown = await verify('unknown-token-value');
    expect(unknown.status).toBe(400);
    expect(errorCode(unknown.body)).toBe('VALIDATION_ERROR');
    expect(unknown.body).not.toHaveProperty('error.details');

    const registered = await register('ORGANIZER', 'expired@example.com');
    const userId = (registered.body as { data: { id: string } }).data.id;
    const token = latestVerification().token;
    await prisma.actionToken.updateMany({
      where: { tokenHash: sha256Hex(token) },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    const expired = await verify(token);
    expect(expired.status).toBe(400);
    expect(errorCode(expired.body)).toBe('VALIDATION_ERROR');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(user.status).toBe('UNVERIFIED');
    expect(user.verifiedAt).toBeNull();
    const tokenRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(token) },
    });
    expect(tokenRow.usedAt).toBeNull();
  });

  it('resend cancels the old token, issues a new one and applies to normalized email', async () => {
    const registered = await register('ORGANIZER', 'resend@example.com');
    expect(registered.status).toBe(201);
    const userId = (registered.body as { data: { id: string } }).data.id;
    const firstToken = latestVerification().token;

    const resendResponse = await resend('  RESEND@Example.COM ');
    expect(resendResponse.status).toBe(202);
    expect(resendResponse.body).toEqual({ data: { ok: true } });
    const secondToken = latestVerification().token;
    expect(secondToken).not.toBe(firstToken);

    const firstRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(firstToken) },
    });
    expect(firstRow.usedAt).toBeInstanceOf(Date);
    const secondRow = await prisma.actionToken.findUniqueOrThrow({
      where: { tokenHash: sha256Hex(secondToken) },
    });
    expect(secondRow.usedAt).toBeNull();
    expect(await prisma.actionToken.count({ where: { userId, purpose: 'VERIFY' } })).toBe(2);
    expect(await prisma.user.count({ where: { email: 'resend@example.com' } })).toBe(1);

    const oldVerify = await verify(firstToken);
    expect(oldVerify.status).toBe(400);
    const newVerify = await verify(secondToken);
    expect(newVerify.status).toBe(200);
    expect(newVerify.body).toEqual({ data: { status: 'ACTIVE' } });
  });

  it('resend returns 202 for unknown and already verified emails without creating tokens', async () => {
    const unknown = await resend('unknown@example.com');
    expect(unknown.status).toBe(202);
    expect(unknown.body).toEqual({ data: { ok: true } });
    expect(await prisma.actionToken.count()).toBe(0);
    expect(verificationMails).toHaveLength(0);

    const registered = await register('ORGANIZER', 'already@example.com');
    expect(registered.status).toBe(201);
    const token = latestVerification().token;
    expect((await verify(token)).status).toBe(200);
    const tokenCountBefore = await prisma.actionToken.count();
    verificationMails = [];

    const alreadyVerified = await resend('already@example.com');
    expect(alreadyVerified.status).toBe(202);
    expect(alreadyVerified.body).toEqual({ data: { ok: true } });
    expect(await prisma.actionToken.count()).toBe(tokenCountBefore);
    expect(verificationMails).toHaveLength(0);
  });

  it('limits resend to 3 requests per 15 minutes per IP and email', async () => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const response = await resend('resend-limit@example.com');
      expect(response.status).toBe(202);
    }

    const limited = await resend('resend-limit@example.com');
    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe('RATE_LIMITED');
    const retryAfter = Number(limited.headers['retry-after']);
    expect(Number.isFinite(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThan(0);

    const anotherEmail = await resend('another-resend-limit@example.com');
    expect(anotherEmail.status).toBe(202);
  });

  it('completes registration and verification even when SMTP fails', async () => {
    failNextVerification = true;
    const response = await register('ORGANIZER', 'smtp-down@example.com');
    expect(response.status).toBe(201);
    expect(failNextVerification).toBe(false);
    expect(verificationMails).toHaveLength(0);
    const userId = (response.body as { data: { id: string } }).data.id;
    expect(await prisma.user.count({ where: { id: userId } })).toBe(1);
    expect(await prisma.actionToken.count({ where: { userId, purpose: 'VERIFY' } })).toBe(1);
    expect(
      await prisma.auditLog.count({
        where: { entityId: userId, action: 'registered' },
      }),
    ).toBe(1);
  });
});
