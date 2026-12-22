import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import type { PrismaClient, Role } from '../../src/generated/prisma/client.js';
import { PasswordHasher } from '../../src/modules/auth/password-hasher.js';
import { createTestPrisma, truncateAll } from './helpers.js';

const PASSWORD = 'Correct-Horse-Battery-1';

function authToken(response: request.Response): string {
  const body = response.body as { data: { accessToken: string } };
  return body.data.accessToken;
}

describe('Events, catalog and suppliers', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;

  async function createUser(
    email: string,
    role: Role,
    options: { status?: 'ACTIVE' | 'BLOCKED' } = {},
  ): Promise<{ id: string; supplierId: string | null }> {
    const created = await prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: `Пользователь ${email}`,
        role,
        status: options.status ?? 'ACTIVE',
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

  function authed(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    token: string,
  ): request.Test {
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

  it('handles event ownership, validation, versions, transitions and money fields', async () => {
    const organizer = await createUser('organizer@example.com', 'ORGANIZER');
    await createUser('other@example.com', 'ORGANIZER');
    await createUser('purchaser@example.com', 'PURCHASER');
    const supplier = await createUser('supplier@example.com', 'SUPPLIER');
    const token = await login('organizer@example.com');
    const otherToken = await login('other@example.com');
    const purchaserToken = await login('purchaser@example.com');

    const forbidden = await authed('get', '/api/events', purchaserToken);
    expect(forbidden.status).toBe(403);

    const badDates = await authed('post', '/api/events', token).send({
      name: 'Тест',
      type: 'Конференция',
      location: 'Москва',
      startAt: '2026-12-20T10:00:00.000Z',
      endAt: '2026-12-19T10:00:00.000Z',
      budget: '1000.00',
    });
    expect(badDates.status).toBe(400);

    const zeroBudget = await authed('post', '/api/events', token).send({
      name: 'Тест',
      type: 'Конференция',
      location: 'Москва',
      startAt: '2026-12-20T10:00:00.000Z',
      endAt: '2026-12-21T10:00:00.000Z',
      budget: '0.00',
    });
    expect(zeroBudget.status).toBe(400);

    const created = await authed('post', '/api/events', token).send({
      name: 'Ежегодная конференция',
      type: 'Конференция',
      location: 'Москва',
      startAt: '2026-12-20T10:00:00.000Z',
      endAt: '2026-12-21T10:00:00.000Z',
      budget: '1000.00',
      description: 'Описание',
    });
    expect(created.status).toBe(201);
    const event = (created.body as { data: Record<string, unknown> }).data;
    expect(event.organizerId).toBe(organizer.id);
    expect(event.status).toBe('PLANNING');
    expect(event.budget).toBe('1000.00');
    expect(event.committed).toBe('0.00');
    expect(event.remaining).toBe('1000.00');
    expect(event.paid).toBe('0.00');

    const eventId = String(event.id);
    expect((await authed('get', `/api/events/${eventId}`, otherToken)).status).toBe(404);
    expect((await authed('get', `/api/events/${eventId}`, token)).status).toBe(200);

    const stale = await authed('patch', `/api/events/${eventId}`, token).send({
      version: 99,
      name: 'Новое имя',
    });
    expect(stale.status).toBe(409);
    expect((stale.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

    const updated = await authed('patch', `/api/events/${eventId}`, token).send({
      version: 1,
      name: 'Новое имя',
      budget: '2000.00',
    });
    expect(updated.status).toBe(200);
    const updatedBody = (
      updated.body as { data: { version: number; name: string; budget: string } }
    ).data;
    expect(updatedBody.version).toBe(2);
    expect(updatedBody.name).toBe('Новое имя');
    expect(updatedBody.budget).toBe('2000.00');

    const request = await prisma.purchaseRequest.create({
      data: {
        eventId,
        title: 'Заявка',
        deadline: new Date('2026-12-21T09:00:00.000Z'),
        budgetLimit: '500.00',
        committed: '150.00',
      },
    });
    const revision = await prisma.revision.create({
      data: {
        requestId: request.id,
        number: 1,
        authorId: organizer.id,
        snapshot: {},
        total: '100.00',
      },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        revisionId: revision.id,
        supplierId: supplier.supplierId ?? '',
        pickup: 'Склад',
        destination: 'Москва',
        delivery: '0.00',
        total: '100.00',
      },
    });
    await prisma.payment.create({
      data: {
        orderId: order.id,
        actorId: organizer.id,
        amount: '80.00',
        requestKey: randomUUID(),
      },
    });

    const card = await authed('get', `/api/events/${eventId}`, token);
    const cardBody = (
      card.body as {
        data: { committed: string; remaining: string; paid: string };
      }
    ).data;
    expect(cardBody.committed).toBe('150.00');
    expect(cardBody.remaining).toBe('1850.00');
    expect(cardBody.paid).toBe('80.00');

    const list = await authed('get', '/api/events?q=новое&page=1&pageSize=10', token);
    expect(list.status).toBe(200);
    expect((list.body as { meta: { total: number } }).meta.total).toBe(1);
    expect((await authed('get', '/api/events?sort=unknown', token)).status).toBe(400);

    expect((await authed('delete', `/api/events/${eventId}?version=2`, token)).status).toBe(409);

    const activated = await authed('post', `/api/events/${eventId}/activate`, token).send({
      version: 2,
    });
    expect(activated.status).toBe(200);
    expect((activated.body as { data: { status: string } }).data.status).toBe('ACTIVE');

    const completedOpen = await authed('post', `/api/events/${eventId}/complete`, token).send({
      version: 3,
    });
    expect(completedOpen.status).toBe(409);

    const cancelWithOrder = await authed('post', `/api/events/${eventId}/cancel`, token).send({
      version: 3,
      reason: 'Отмена',
    });
    expect(cancelWithOrder.status).toBe(409);

    await prisma.purchaseRequest.update({
      where: { id: request.id },
      data: { status: 'COMPLETED' },
    });
    const completed = await authed('post', `/api/events/${eventId}/complete`, token).send({
      version: 3,
    });
    expect(completed.status).toBe(200);
    expect((completed.body as { data: { status: string } }).data.status).toBe('COMPLETED');

    const archived = await authed('post', `/api/events/${eventId}/archive`, token).send({
      version: 4,
    });
    expect(archived.status).toBe(200);
    expect((archived.body as { data: { status: string } }).data.status).toBe('ARCHIVED');

    const second = await authed('post', '/api/events', token).send({
      name: 'Второе мероприятие',
      type: 'Выставка',
      location: 'Казань',
      startAt: '2027-02-10T10:00:00.000Z',
      endAt: '2027-02-11T10:00:00.000Z',
      budget: '300.00',
    });
    const secondId = (second.body as { data: { id: string } }).data.id;
    expect(
      (await authed('post', `/api/events/${secondId}/activate`, token).send({ version: 1 })).status,
    ).toBe(200);
    const cancelled = await authed('post', `/api/events/${secondId}/cancel`, token).send({
      version: 2,
      reason: 'Отмена',
    });
    expect(cancelled.status).toBe(200);
    expect((cancelled.body as { data: { status: string } }).data.status).toBe('CANCELLED');
    expect(
      (await authed('post', `/api/events/${secondId}/archive`, token).send({ version: 3 })).status,
    ).toBe(200);

    const draft = await authed('post', '/api/events', token).send({
      name: 'Черновик',
      type: 'Выставка',
      location: 'Санкт-Петербург',
      startAt: '2027-01-10T10:00:00.000Z',
      endAt: '2027-01-11T10:00:00.000Z',
      budget: '500.00',
    });
    const draftId = (draft.body as { data: { id: string } }).data.id;
    expect((await authed('delete', `/api/events/${draftId}?version=1`, token)).status).toBe(204);
    expect((await authed('get', `/api/events/${draftId}`, token)).status).toBe(404);
  });

  it('manages catalog with role checks, versions, search and immutable unit fields', async () => {
    await createUser('admin@example.com', 'ADMIN');
    await createUser('purchaser@example.com', 'PURCHASER');
    await createUser('organizer@example.com', 'ORGANIZER');
    const adminToken = await login('admin@example.com');
    const purchaserToken = await login('purchaser@example.com');
    const organizerToken = await login('organizer@example.com');

    expect(
      (
        await authed('post', '/api/categories', purchaserToken).send({
          name: 'Посуда',
        })
      ).status,
    ).toBe(403);

    const category = await authed('post', '/api/categories', adminToken).send({
      name: 'Посуда',
    });
    expect(category.status).toBe(201);
    const categoryId = (category.body as { data: { id: string } }).data.id;

    expect(
      (
        await authed('post', '/api/categories', adminToken).send({
          name: 'посуда',
        })
      ).status,
    ).toBe(409);

    const unit = await authed('post', '/api/units', adminToken).send({
      code: 'шт',
      name: 'Штука',
      fractional: false,
    });
    expect(unit.status).toBe(201);
    const unitId = (unit.body as { data: { id: string } }).data.id;

    const immutable = await authed('patch', `/api/units/${unitId}`, adminToken).send({
      version: 1,
      code: 'кг',
      fractional: true,
    });
    expect(immutable.status).toBe(400);

    const updatedUnit = await authed('patch', `/api/units/${unitId}`, adminToken).send({
      version: 1,
      name: 'Штука (обновлено)',
      active: true,
    });
    expect(updatedUnit.status).toBe(200);
    expect((updatedUnit.body as { data: { version: number } }).data.version).toBe(2);

    expect(
      (
        await authed('post', '/api/products', organizerToken).send({
          name: 'Стакан',
          categoryId,
          unitId,
        })
      ).status,
    ).toBe(403);

    const product = await authed('post', '/api/products', purchaserToken).send({
      name: 'Стакан бумажный',
      categoryId,
      unitId,
      details: '200 мл',
    });
    expect(product.status).toBe(201);
    const productId = (product.body as { data: { id: string } }).data.id;

    const conflict = await authed('patch', `/api/products/${productId}`, purchaserToken).send({
      version: 5,
      name: 'Другое',
    });
    expect(conflict.status).toBe(409);
    expect((conflict.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

    const productUpdated = await authed('patch', `/api/products/${productId}`, purchaserToken).send(
      {
        version: 1,
        name: 'Стакан 200 мл',
      },
    );
    expect(productUpdated.status).toBe(200);
    expect((productUpdated.body as { data: { version: number } }).data.version).toBe(2);

    const products = await authed(
      'get',
      '/api/products?q=стакан&categoryId=' + categoryId + '&page=1&pageSize=10',
      organizerToken,
    );
    expect(products.status).toBe(200);
    expect((products.body as { meta: { total: number } }).meta.total).toBe(1);
    expect((products.body as { data: { name: string }[] }).data[0]?.name).toBe('Стакан 200 мл');

    expect(
      (await authed('delete', `/api/products/${productId}?version=2`, purchaserToken)).status,
    ).toBe(204);
    expect((await authed('get', `/api/products/${productId}`, organizerToken)).status).toBe(404);
    expect((await authed('get', '/api/products', organizerToken)).body).toMatchObject({
      meta: { total: 0 },
    });

    const categories = await authed('get', '/api/categories?q=посуд&active=true', organizerToken);
    expect(categories.status).toBe(200);
    expect((categories.body as { meta: { total: number } }).meta.total).toBe(1);
  });

  it('lists only active suppliers for purchaser and updates supplier profile with version', async () => {
    const activeSupplier = await createUser('active-supplier@example.com', 'SUPPLIER');
    await createUser('blocked-supplier@example.com', 'SUPPLIER', { status: 'BLOCKED' });
    await createUser('purchaser@example.com', 'PURCHASER');
    const purchaserToken = await login('purchaser@example.com');
    const supplierToken = await login('active-supplier@example.com');

    expect((await authed('get', '/api/suppliers', supplierToken)).status).toBe(403);

    const list = await authed('get', '/api/suppliers?q=постав', purchaserToken);
    expect(list.status).toBe(200);
    const listBody = list.body as {
      data: { id: string; name: string; pickupAddress?: string }[];
      meta: { total: number };
    };
    expect(listBody.meta.total).toBe(1);
    expect(listBody.data[0]?.id).toBe(activeSupplier.supplierId);
    expect(listBody.data[0]?.pickupAddress).toBeUndefined();

    const me = await authed('get', '/api/suppliers/me', supplierToken);
    expect(me.status).toBe(200);
    expect((me.body as { data: { pickupAddress: string } }).data.pickupAddress).toBe(
      'г. Тестовск, ул. Складская, д. 1',
    );

    const stale = await authed('patch', '/api/suppliers/me', supplierToken).send({
      version: 10,
      name: 'Новое имя',
    });
    expect(stale.status).toBe(409);
    expect((stale.body as { error: { code: string } }).error.code).toBe('VERSION_CONFLICT');

    const updated = await authed('patch', '/api/suppliers/me', supplierToken).send({
      version: 1,
      pickupAddress: 'г. Тестовск, ул. Новая, д. 2',
    });
    expect(updated.status).toBe(200);
    expect(
      (updated.body as { data: { version: number; pickupAddress: string } }).data,
    ).toMatchObject({
      version: 2,
      pickupAddress: 'г. Тестовск, ул. Новая, д. 2',
    });
  });
});
