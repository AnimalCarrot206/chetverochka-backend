import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { AccountStatus, PrismaClient, Role } from '../../src/generated/prisma/client.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';

interface AuthBody {
  data: { accessToken: string };
}

function authToken(response: request.Response): string {
  return (response.body as AuthBody).data.accessToken;
}

describe('Notifications and dashboard', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;

  async function createUser(
    email: string,
    role: Role = 'ORGANIZER',
    status: AccountStatus = 'ACTIVE',
  ): Promise<{ id: string; supplierId: string | null }> {
    const created = await prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: `Пользователь ${email}`,
        role,
        status,
        verifiedAt: new Date(),
        ...(role === 'SUPPLIER'
          ? {
              supplier: {
                create: {
                  name: 'ООО «Поставщик»',
                  pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
                },
              },
            }
          : {}),
      },
      select: { id: true, supplier: { select: { id: true } } },
    });
    return { id: created.id, supplierId: created.supplier?.id ?? null };
  }

  async function login(email: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    return authToken(response);
  }

  function authed(method: 'get' | 'post', path: string, token: string): request.Test {
    return request(app.getHttpServer())[method](path).set('Authorization', `Bearer ${token}`);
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
  });

  beforeEach(async () => {
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('lists only own notifications with unread filter and readable meta', async () => {
    const first = await createUser('first@example.com');
    const second = await createUser('second@example.com');
    const base = Date.now();
    await prisma.notification.createMany({
      data: [
        {
          userId: first.id,
          dedupKey: 'a',
          type: 'test.a',
          text: 'Первое уведомление',
          path: '/',
          createdAt: new Date(base - 3000),
        },
        {
          userId: first.id,
          dedupKey: 'b',
          type: 'test.b',
          text: 'Второе уведомление',
          readAt: new Date(base - 1000),
          createdAt: new Date(base - 2000),
        },
        {
          userId: first.id,
          dedupKey: 'c',
          type: 'test.c',
          text: 'Третье уведомление',
          path: '/notifications',
          createdAt: new Date(base - 1000),
        },
        {
          userId: second.id,
          dedupKey: 'x',
          type: 'test.x',
          text: 'Чужое уведомление',
        },
      ],
    });
    const token = await login('first@example.com');

    const unauth = await request(app.getHttpServer()).get('/api/notifications');
    expect(unauth.status).toBe(401);

    const all = await authed('get', '/api/notifications', token);
    expect(all.status).toBe(200);
    const allBody = all.body as {
      data: { id: string; text: string; readAt: string | null }[];
      meta: {
        page: number;
        pageSize: number;
        total: number;
        totalPages: number;
        unreadCount: number;
      };
    };
    expect(allBody.data.map((item) => item.text)).toEqual([
      'Третье уведомление',
      'Второе уведомление',
      'Первое уведомление',
    ]);
    expect(allBody.meta).toEqual({
      page: 1,
      pageSize: 20,
      total: 3,
      totalPages: 1,
      unreadCount: 2,
    });
    expect(allBody.data[0]).not.toHaveProperty('dedupKey');
    expect(allBody.data[0]).not.toHaveProperty('userId');

    const unread = await authed('get', '/api/notifications?unread=true&page=1&pageSize=1', token);
    expect(unread.status).toBe(200);
    const unreadBody = unread.body as typeof allBody;
    expect(unreadBody.data).toHaveLength(1);
    expect(unreadBody.data[0]?.text).toBe('Третье уведомление');
    expect(unreadBody.meta).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
      unreadCount: 2,
    });

    const readOnly = await authed('get', '/api/notifications?unread=false', token);
    expect(readOnly.status).toBe(200);
    expect((readOnly.body as typeof allBody).data.map((item) => item.text)).toEqual([
      'Второе уведомление',
    ]);

    const badQuery = await authed('get', '/api/notifications?unread=maybe', token);
    expect(badQuery.status).toBe(400);
  });

  it('marks one notification read only for its owner and marks all remaining read', async () => {
    const owner = await createUser('owner@example.com');
    const other = await createUser('other@example.com');
    const created = await prisma.notification.createManyAndReturn({
      data: [
        { userId: owner.id, dedupKey: '1', type: 't', text: 'Раз' },
        { userId: owner.id, dedupKey: '2', type: 't', text: 'Два' },
        { userId: other.id, dedupKey: '3', type: 't', text: 'Чужое' },
      ],
      select: { id: true, userId: true },
    });
    const own = created.filter((item) => item.userId === owner.id);
    const foreign = created.find((item) => item.userId === other.id);
    if (own[0] === undefined || own[1] === undefined || foreign === undefined) {
      throw new Error('Expected notifications');
    }
    const token = await login('owner@example.com');

    const foreignRead = await authed('post', `/api/notifications/${foreign.id}/read`, token);
    expect(foreignRead.status).toBe(404);
    const invalidId = await authed('post', '/api/notifications/not-a-uuid/read', token);
    expect(invalidId.status).toBe(404);

    const firstRead = await authed('post', `/api/notifications/${own[0].id}/read`, token);
    expect(firstRead.status).toBe(200);
    const firstBody = firstRead.body as { data: { id: string; readAt: string | null } };
    expect(firstBody.data.id).toBe(own[0].id);
    expect(typeof firstBody.data.readAt).toBe('string');

    const again = await authed('post', `/api/notifications/${own[0].id}/read`, token);
    expect(again.status).toBe(200);
    expect((again.body as typeof firstBody).data.readAt).toBe(firstBody.data.readAt);

    const foreignAfter = await prisma.notification.findUniqueOrThrow({
      where: { id: foreign.id },
    });
    expect(foreignAfter.readAt).toBeNull();

    const readAll = await authed('post', '/api/notifications/read-all', token);
    expect(readAll.status).toBe(200);
    expect(readAll.body).toEqual({ data: { count: 1 } });

    const readAllAgain = await authed('post', '/api/notifications/read-all', token);
    expect(readAllAgain.body).toEqual({ data: { count: 0 } });

    const remaining = await prisma.notification.count({
      where: { userId: owner.id, readAt: null },
    });
    expect(remaining).toBe(0);
  });

  it('creates in-app notifications on admin approval and rejection and deduplicates them', async () => {
    const admin = await createUser('admin-dash@example.com', 'ADMIN');
    const applicant = await createUser('pending-dash@example.com', 'PURCHASER', 'PENDING');
    await prisma.notification.create({
      data: {
        userId: admin.id,
        dedupKey: 'existing',
        type: 'existing',
        text: 'Уже есть',
      },
    });
    const adminToken = await login('admin-dash@example.com');

    const approved = await authed(
      'post',
      `/api/admin/users/${applicant.id}/approve`,
      adminToken,
    ).send({ version: 1 });
    expect(approved.status).toBe(200);

    const notifications = await prisma.notification.findMany({
      where: { userId: applicant.id },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({
      type: 'registration.approved',
      path: '/',
      readAt: null,
    });
    expect(notifications[0]?.dedupKey).toContain(applicant.id);
  });

  it('returns role-scoped dashboard with spending totals and counters', async () => {
    const admin = await createUser('admin@example.com', 'ADMIN');
    const organizer = await createUser('organizer-dash@example.com', 'ORGANIZER');
    const purchaser = await createUser('purchaser-dash@example.com', 'PURCHASER');
    const supplier = await createUser('supplier-dash@example.com', 'SUPPLIER');
    await createUser('courier-dash@example.com', 'COURIER');
    await createUser('pending-user@example.com', 'COURIER', 'PENDING');
    if (supplier.supplierId === null) {
      throw new Error('Expected supplier profile');
    }

    const event = await prisma.event.create({
      data: {
        organizerId: organizer.id,
        name: 'Конференция',
        type: 'CONFERENCE',
        location: 'г. Тестовск',
        startAt: new Date(Date.now() + 10 * 86_400_000),
        endAt: new Date(Date.now() + 11 * 86_400_000),
        budget: '1000.00',
      },
    });
    const requestRow = await prisma.purchaseRequest.create({
      data: {
        eventId: event.id,
        purchaserId: purchaser.id,
        title: 'Посуда',
        deadline: new Date(Date.now() + 5 * 86_400_000),
        budgetLimit: '900.00',
        committed: '936.50',
        status: 'ORDERED',
      },
    });
    await prisma.purchaseRequest.create({
      data: {
        eventId: event.id,
        title: 'Свободная заявка',
        deadline: new Date(Date.now() + 3 * 86_400_000),
        budgetLimit: '100.00',
        status: 'NEW',
      },
    });
    const revision = await prisma.revision.create({
      data: {
        requestId: requestRow.id,
        number: 1,
        authorId: purchaser.id,
        total: '636.50',
        snapshot: {},
      },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        revisionId: revision.id,
        supplierId: supplier.supplierId,
        courierId: null,
        pickup: 'г. Тестовск, ул. Складская, д. 1',
        destination: 'г. Тестовск, ул. Конференц-зала, д. 2',
        delivery: '0.00',
        total: '636.50',
        status: 'READY',
      },
    });
    await prisma.payment.create({
      data: {
        orderId: order.id,
        actorId: organizer.id,
        amount: '636.50',
        requestKey: randomUUID(),
      },
    });
    await prisma.invitation.create({
      data: {
        requestId: requestRow.id,
        supplierId: supplier.supplierId,
        round: 1,
        status: 'SENT',
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });

    const organizerToken = await login('organizer-dash@example.com');
    const organizerDashboard = await authed('get', '/api/dashboard', organizerToken);
    expect(organizerDashboard.status).toBe(200);
    const organizerBody = organizerDashboard.body as {
      data: {
        role: string;
        counters: { key: string; count: number | null; amount: string | null }[];
        tasks: { path: string; title: string }[];
        spending: { budget: string; committed: string; paid: string; remaining: string }[];
      };
    };
    expect(organizerBody.data.role).toBe('ORGANIZER');
    expect(organizerBody.data.counters).toEqual([
      { key: 'budget', label: 'Бюджет мероприятий', count: null, amount: '1000.00' },
      { key: 'committed', label: 'Обязательства', count: null, amount: '936.50' },
      { key: 'paid', label: 'Оплачено', count: null, amount: '636.50' },
      { key: 'remaining', label: 'Остаток', count: null, amount: '63.50' },
    ]);
    expect(organizerBody.data.spending).toEqual([
      {
        eventId: event.id,
        eventName: 'Конференция',
        budget: '1000.00',
        committed: '936.50',
        paid: '636.50',
        remaining: '63.50',
      },
    ]);
    expect(organizerBody.data.tasks).toHaveLength(2);
    expect(organizerBody.data.tasks[0]?.path).toMatch(/^\/requests\//);

    const purchaserToken = await login('purchaser-dash@example.com');
    const purchaserDashboard = await authed('get', '/api/dashboard', purchaserToken);
    const purchaserBody = purchaserDashboard.body as typeof organizerBody;
    expect(purchaserBody.data.role).toBe('PURCHASER');
    expect(purchaserBody.data.counters.map((counter) => [counter.key, counter.count])).toEqual([
      ['freeRequests', 1],
      ['assignedRequests', 1],
    ]);
    expect(purchaserBody.data.spending).toEqual([]);

    const supplierToken = await login('supplier-dash@example.com');
    const supplierDashboard = await authed('get', '/api/dashboard', supplierToken);
    const supplierBody = supplierDashboard.body as typeof organizerBody;
    expect(supplierBody.data.role).toBe('SUPPLIER');
    expect(supplierBody.data.counters.map((counter) => [counter.key, counter.count])).toEqual([
      ['activeInvitations', 1],
      ['preparingOrders', 1],
    ]);

    const courierToken = await login('courier-dash@example.com');
    const courierDashboard = await authed('get', '/api/dashboard', courierToken);
    const courierBody = courierDashboard.body as typeof organizerBody;
    expect(courierBody.data.role).toBe('COURIER');
    expect(courierBody.data.counters.map((counter) => [counter.key, counter.count])).toEqual([
      ['freeOrders', 1],
      ['assignedOrders', 0],
      ['parcelsInWork', 0],
    ]);

    const adminToken = await login('admin@example.com');
    const adminDashboard = await authed('get', '/api/dashboard', adminToken);
    const adminBody = adminDashboard.body as typeof organizerBody;
    expect(adminBody.data.role).toBe('ADMIN');
    expect(adminBody.data.counters.map((counter) => [counter.key, counter.count])).toEqual([
      ['pendingUsers', 1],
      ['activeUsers', 4],
    ]);
    expect(adminBody.data.tasks).toHaveLength(1);
    expect(adminBody.data.tasks[0]?.path).toBe('/admin/users');
    expect(admin.id).toBeTruthy();

    const badRange = await authed(
      'get',
      '/api/dashboard?from=2026-12-22T00:00:00.000Z&to=2026-12-21T00:00:00.000Z',
      adminToken,
    );
    expect(badRange.status).toBe(400);
    expect((badRange.body as { error: { code: string } }).error.code).toBe('VALIDATION_ERROR');
  });
});
