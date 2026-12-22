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
  return (response.body as { data: { accessToken: string } }).data.accessToken;
}

function errorCode(response: request.Response): string {
  return (response.body as { error: { code: string } }).error.code;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function dataOf<T>(response: request.Response): T {
  return (response.body as { data: T }).data;
}

interface UserRef {
  id: string;
  email: string;
}

interface OrderFixture {
  orderId: string;
  eventId: string;
  requestId: string;
  supplierId: string;
}

interface OrderBody {
  id: string;
  requestId: string;
  supplierId: string;
  courierId: string | null;
  pickup: string;
  destination: string;
  delivery?: string;
  total?: string;
  status: string;
  version: number;
  paidAt?: string | null;
  lines: { id: string; name: string; quantity: string; price?: string; subtotal?: string }[];
}

interface PaymentBody {
  id: string;
  orderId: string;
  amount: string;
  paidAt: string;
  mode: string;
}

describe('Orders views and payments', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitId: string;
  let categoryId: string;

  async function createUser(email: string, role: Role): Promise<UserRef> {
    return prisma.user.create({
      data: {
        email,
        passwordHash,
        fullName: `Пользователь ${role}`,
        role,
        status: 'ACTIVE',
        verifiedAt: new Date(),
      },
      select: { id: true, email: true },
    });
  }

  async function createSupplier(
    email: string,
    name: string,
  ): Promise<UserRef & { supplierId: string }> {
    const user = await createUser(email, 'SUPPLIER');
    const supplier = await prisma.supplier.create({
      data: { userId: user.id, name, pickupAddress: 'Москва, склад 1' },
      select: { id: true },
    });
    return { ...user, supplierId: supplier.id };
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

  async function createOrder(
    organizer: UserRef,
    purchaser: UserRef,
    supplier: UserRef & { supplierId: string },
    courier: UserRef | null,
    eventId?: string,
  ): Promise<OrderFixture> {
    const resolvedEventId =
      eventId ??
      (
        await prisma.event.create({
          data: {
            organizerId: organizer.id,
            name: 'Мероприятие оплаты',
            type: 'Конференция',
            location: 'Москва, зал А',
            startAt: new Date(Date.now() + 10 * 86_400_000),
            endAt: new Date(Date.now() + 20 * 86_400_000),
            budget: '5000.00',
          },
          select: { id: true },
        })
      ).id;
    const purchaseRequest = await prisma.purchaseRequest.create({
      data: {
        eventId: resolvedEventId,
        purchaserId: purchaser.id,
        title: 'Закупка для оплаты',
        deadline: new Date(Date.now() + 15 * 86_400_000),
        budgetLimit: '1000.00',
        status: 'ORDERED',
        revisionNo: 1,
        committed: '636.50',
      },
      select: { id: true },
    });
    const revision = await prisma.revision.create({
      data: {
        requestId: purchaseRequest.id,
        number: 1,
        authorId: purchaser.id,
        snapshot: {},
        total: '636.50',
      },
      select: { id: true },
    });
    const item = await prisma.item.create({
      data: {
        requestId: purchaseRequest.id,
        name: 'Стаканы',
        categoryId,
        unitId,
        quantity: '1.000',
      },
      select: { id: true },
    });
    const invitation = await prisma.invitation.create({
      data: {
        requestId: purchaseRequest.id,
        supplierId: supplier.supplierId,
        round: 1,
        status: 'ANSWERED',
        expiresAt: new Date(Date.now() + 5 * 86_400_000),
      },
      select: { id: true },
    });
    const offer = await prisma.offer.create({
      data: {
        invitationId: invitation.id,
        itemId: item.id,
        price: '536.50',
      },
      select: { id: true },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        revisionId: revision.id,
        supplierId: supplier.supplierId,
        courierId: courier?.id ?? null,
        pickup: 'Москва, склад 1',
        destination: 'Москва, зал А',
        delivery: '100.00',
        total: '636.50',
        lines: {
          create: {
            offerId: offer.id,
            name: 'Стаканы',
            unitCode: 'шт',
            quantity: '1.000',
            price: '536.50',
            subtotal: '536.50',
          },
        },
      },
      select: { id: true },
    });
    return {
      orderId: order.id,
      eventId: resolvedEventId,
      requestId: purchaseRequest.id,
      supplierId: supplier.supplierId,
    };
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
    unitId = (await prisma.unit.create({ data: { code: 'шт', name: 'Штука', fractional: false } }))
      .id;
    categoryId = (await prisma.category.create({ data: { name: 'Посуда' } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('T15: pays once, repeats by the same key, rejects a second payment and a key for another order, and hides prices from courier', async () => {
    const organizer = await createUser('org-t15@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t15@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t15@test.local', 'Поставщик Т15');
    const courier = await createUser('cour-t15@test.local', 'COURIER');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const supplierToken = await login(supplier.email);
    const courierToken = await login(courier.email);
    const first = await createOrder(organizer, purchaser, supplier, courier);
    const second = await createOrder(organizer, purchaser, supplier, null, first.eventId);

    const key = randomUUID();
    const paid = await authed('post', `/api/orders/${first.orderId}/pay`, organizerToken)
      .set('Idempotency-Key', key)
      .send({ version: 1 });
    expect(paid.status).toBe(200);
    const paidData = dataOf<{ payment: PaymentBody; orderStatus: string }>(paid);
    expect(paidData.orderStatus).toBe('PAID');
    expect(paidData.payment).toMatchObject({
      orderId: first.orderId,
      amount: '636.50',
      mode: 'SIMULATED',
    });
    expect(await prisma.payment.count()).toBe(1);
    const storedPayment = await prisma.payment.findUniqueOrThrow({
      where: { orderId: first.orderId },
      select: {
        amount: true,
        requestKey: true,
        actorId: true,
        order: { select: { status: true, version: true, total: true } },
      },
    });
    expect(storedPayment.amount.toFixed(2)).toBe('636.50');
    expect(storedPayment.requestKey).toBe(key);
    expect(storedPayment.actorId).toBe(organizer.id);
    expect(storedPayment.order).toMatchObject({ status: 'PAID', version: 2 });
    const notifications = await prisma.notification.findMany({
      select: { userId: true, type: true },
      orderBy: { userId: 'asc' },
    });
    expect(notifications).toHaveLength(2);
    expect(notifications.map((row) => row.userId).sort()).toEqual(
      [supplier.id, purchaser.id].sort(),
    );
    expect(notifications.every((row) => row.type === 'order.paid')).toBe(true);

    // Повтор с тем же ключом возвращает прежний результат даже с устаревшей версией.
    const repeated = await authed('post', `/api/orders/${first.orderId}/pay`, organizerToken)
      .set('Idempotency-Key', key)
      .send({ version: 1 });
    expect(repeated.status).toBe(200);
    expect(dataOf<{ payment: PaymentBody }>(repeated).payment.id).toBe(paidData.payment.id);
    expect(await prisma.payment.count()).toBe(1);
    expect(await prisma.notification.count()).toBe(2);

    // Второй платёж другим ключом — 409 PAYMENT_EXISTS, дубля нет.
    const secondKey = await authed('post', `/api/orders/${first.orderId}/pay`, organizerToken)
      .set('Idempotency-Key', randomUUID())
      .send({ version: 2 });
    expect(secondKey.status).toBe(409);
    expect(errorCode(secondKey)).toBe('PAYMENT_EXISTS');
    expect(await prisma.payment.count()).toBe(1);

    // Тот же ключ для другого заказа — 409 PAYMENT_EXISTS, второй заказ не оплачен.
    const keyForOtherOrder = await authed(
      'post',
      `/api/orders/${second.orderId}/pay`,
      organizerToken,
    )
      .set('Idempotency-Key', key)
      .send({ version: 1 });
    expect(keyForOtherOrder.status).toBe(409);
    expect(errorCode(keyForOtherOrder)).toBe('PAYMENT_EXISTS');
    expect(await prisma.payment.count({ where: { orderId: second.orderId } })).toBe(0);

    // Карточка заказа: организатор видит суммы, курьер — строго без цен.
    const organizerOrder = await authed('get', `/api/orders/${first.orderId}`, organizerToken);
    expect(organizerOrder.status).toBe(200);
    expect(dataOf<OrderBody>(organizerOrder)).toMatchObject({
      status: 'PAID',
      total: '636.50',
      delivery: '100.00',
    });
    expect(dataOf<OrderBody>(organizerOrder).lines[0]).toMatchObject({
      price: '536.50',
      subtotal: '536.50',
    });

    const courierOrder = await authed('get', `/api/orders/${first.orderId}`, courierToken);
    expect(courierOrder.status).toBe(200);
    const courierBody = dataOf<OrderBody>(courierOrder);
    expect(courierBody).toMatchObject({
      id: first.orderId,
      status: 'PAID',
      pickup: 'Москва, склад 1',
      destination: 'Москва, зал А',
    });
    for (const forbidden of ['total', 'delivery', 'paidAt']) {
      expect(courierBody).not.toHaveProperty(forbidden);
    }
    expect(courierBody.lines[0]).toMatchObject({ name: 'Стаканы', quantity: '1.000' });
    expect(courierBody.lines[0]).not.toHaveProperty('price');
    expect(courierBody.lines[0]).not.toHaveProperty('subtotal');

    const courierList = await authed('get', '/api/orders', courierToken);
    expect(courierList.status).toBe(200);
    const courierListData = dataOf<OrderBody[]>(courierList);
    expect(courierListData).toHaveLength(1);
    expect(courierListData[0]?.id).toBe(first.orderId);
    expect(courierListData[0]).not.toHaveProperty('total');
    expect(courierListData[0]?.lines[0]).not.toHaveProperty('price');
    const courierUnassigned = await authed('get', `/api/orders/${second.orderId}`, courierToken);
    expect(courierUnassigned.status).toBe(404);

    const supplierOrder = await authed('get', `/api/orders/${first.orderId}`, supplierToken);
    expect(supplierOrder.status).toBe(200);
    expect(dataOf<OrderBody>(supplierOrder).total).toBe('636.50');
    const purchaserOrder = await authed('get', `/api/orders/${first.orderId}`, purchaserToken);
    expect(purchaserOrder.status).toBe(200);
  });

  it('T16: rejects extra payment fields with 400 without reflecting them, and rejects foreign orders', async () => {
    const organizer = await createUser('org-t16@test.local', 'ORGANIZER');
    const otherOrganizer = await createUser('org2-t16@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t16@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t16@test.local', 'Поставщик Т16');
    const organizerToken = await login(organizer.email);
    const otherOrganizerToken = await login(otherOrganizer.email);
    const purchaserToken = await login(purchaser.email);
    const fixture = await createOrder(organizer, purchaser, supplier, null);

    const sentinelField = 'cardNumberSentinel';
    const sentinelValue = 'SENTINEL-CARD-9999';
    const extra = await authed('post', `/api/orders/${fixture.orderId}/pay`, organizerToken)
      .set('Idempotency-Key', randomUUID())
      .send({ version: 1, [sentinelField]: sentinelValue });
    expect(extra.status).toBe(400);
    expect(errorCode(extra)).toBe('VALIDATION_ERROR');
    const rawBody = JSON.stringify(extra.body);
    expect(rawBody).not.toContain(sentinelField);
    expect(rawBody).not.toContain(sentinelValue);
    expect(await prisma.payment.count()).toBe(0);
    expect(
      await prisma.purchaseOrder.findUniqueOrThrow({
        where: { id: fixture.orderId },
        select: { status: true, version: true },
      }),
    ).toMatchObject({ status: 'AWAITING_PAYMENT', version: 1 });

    const missingKey = await authed(
      'post',
      `/api/orders/${fixture.orderId}/pay`,
      organizerToken,
    ).send({ version: 1 });
    expect(missingKey.status).toBe(400);
    expect(errorCode(missingKey)).toBe('VALIDATION_ERROR');

    const foreign = await authed('post', `/api/orders/${fixture.orderId}/pay`, otherOrganizerToken)
      .set('Idempotency-Key', randomUUID())
      .send({ version: 1 });
    expect(foreign.status).toBe(404);
    expect(errorCode(foreign)).toBe('NOT_FOUND');

    const wrongRole = await authed('post', `/api/orders/${fixture.orderId}/pay`, purchaserToken)
      .set('Idempotency-Key', randomUUID())
      .send({ version: 1 });
    expect(wrongRole.status).toBe(403);
    expect(await prisma.payment.count()).toBe(0);
  });
});
