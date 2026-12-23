import { execSync } from 'node:child_process';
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

interface ParcelBody {
  id: string;
  orderId: string;
  number: number;
  status: string;
  version: number;
  lines: { orderLineId: string; name: string; unitCode: string; quantity: string }[];
}

interface OrderBody {
  id: string;
  status: string;
  version: number;
  courierId: string | null;
  pickup: string;
  destination: string;
  total?: string;
  pickupAddress?: string;
  lines: { id: string; name: string; quantity: string; price?: string }[];
  parcels?: ParcelBody[];
}

interface OrderFixture {
  orderId: string;
  orderLineId: string;
  eventId: string;
  requestId: string;
}

describe('Deliveries: packing, queue, claim and route', () => {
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

  async function createPaidOrder(
    organizer: UserRef,
    purchaser: UserRef,
    supplier: UserRef & { supplierId: string },
    options: { quantity?: string; deadlineOffsetDays?: number; eventId?: string } = {},
  ): Promise<OrderFixture> {
    const quantity = options.quantity ?? '5.000';
    const eventId =
      options.eventId ??
      (
        await prisma.event.create({
          data: {
            organizerId: organizer.id,
            name: 'Мероприятие доставки',
            type: 'Конференция',
            location: 'Москва, зал А',
            startAt: new Date(Date.now() + 10 * 86_400_000),
            endAt: new Date(Date.now() + 30 * 86_400_000),
            budget: '50000.00',
          },
          select: { id: true },
        })
      ).id;
    const purchaseRequest = await prisma.purchaseRequest.create({
      data: {
        eventId,
        purchaserId: purchaser.id,
        title: 'Закупка для доставки',
        deadline: new Date(Date.now() + (options.deadlineOffsetDays ?? 15) * 86_400_000),
        budgetLimit: '10000.00',
        status: 'ORDERED',
        revisionNo: 1,
        committed: '1000.00',
      },
      select: { id: true },
    });
    const revision = await prisma.revision.create({
      data: {
        requestId: purchaseRequest.id,
        number: 1,
        authorId: purchaser.id,
        snapshot: {},
        total: '1000.00',
      },
      select: { id: true },
    });
    const item = await prisma.item.create({
      data: {
        requestId: purchaseRequest.id,
        name: 'Стаканы',
        categoryId,
        unitId,
        quantity,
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
        price: '100.00',
      },
      select: { id: true },
    });
    const order = await prisma.purchaseOrder.create({
      data: {
        revisionId: revision.id,
        supplierId: supplier.supplierId,
        pickup: 'Москва, склад 1',
        destination: 'Москва, зал А',
        delivery: '100.00',
        total: '600.00',
        status: 'PAID',
        lines: {
          create: {
            offerId: offer.id,
            name: 'Стаканы',
            unitCode: 'шт',
            quantity,
            price: '100.00',
            subtotal: '500.00',
          },
        },
      },
      select: { id: true, lines: { select: { id: true } } },
    });
    return {
      orderId: order.id,
      orderLineId: order.lines[0]?.id ?? '',
      eventId,
      requestId: purchaseRequest.id,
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

  it('T17: splits 5 units into 2+2 with 422 and then into 2+3 creating two PREPARED parcels', async () => {
    const organizer = await createUser('org-t17@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t17@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t17@test.local', 'Поставщик Т17');
    await createUser('cour-t17@test.local', 'COURIER');
    const supplierToken = await login(supplier.email);
    const purchaserToken = await login(purchaser.email);
    const fixture = await createPaidOrder(organizer, purchaser, supplier);

    const packed = await authed('post', `/api/orders/${fixture.orderId}/pack`, supplierToken).send({
      version: 1,
    });
    expect(packed.status).toBe(200);
    expect(dataOf<OrderBody>(packed)).toMatchObject({ status: 'PACKING', version: 2 });

    const wrongSplit = await authed(
      'post',
      `/api/orders/${fixture.orderId}/ready`,
      supplierToken,
    ).send({
      version: 2,
      parcels: [
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '2.000' }] },
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '2.000' }] },
      ],
    });
    expect(wrongSplit.status).toBe(422);
    expect(errorCode(wrongSplit)).toBe('ALLOCATION_MISMATCH');
    expect(await prisma.parcel.count()).toBe(0);
    const stillPacking = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: fixture.orderId },
      select: { status: true, version: true },
    });
    expect(stillPacking).toEqual({ status: 'PACKING', version: 2 });

    const ready = await authed('post', `/api/orders/${fixture.orderId}/ready`, supplierToken).send({
      version: 2,
      parcels: [
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '2.000' }] },
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '3.000' }] },
      ],
    });
    expect(ready.status).toBe(200);
    const readyData = dataOf<OrderBody>(ready);
    expect(readyData).toMatchObject({ status: 'READY', version: 3 });
    expect(readyData.parcels).toHaveLength(2);
    expect(readyData.parcels?.map((parcel) => parcel.status)).toEqual(['PREPARED', 'PREPARED']);
    expect(readyData.parcels?.map((parcel) => parcel.number)).toEqual([1, 2]);
    expect(readyData.parcels?.map((parcel) => parcel.lines[0]?.quantity).sort()).toEqual([
      '2.000',
      '3.000',
    ]);
    expect(await prisma.parcel.count()).toBe(2);
    expect(await prisma.parcelLine.count()).toBe(2);

    const notificationCount = await prisma.notification.count({ where: { type: 'order.ready' } });
    expect(notificationCount).toBe(1);

    // Курьер видит заказ в очереди без цен и коммерческих сумм.
    const courierEmail = 'cour-t17@test.local';
    const courierToken = await login(courierEmail);
    const free = await authed('get', '/api/orders/free', courierToken);
    expect(free.status).toBe(200);
    const freeBody = free.body as {
      data: Record<string, unknown>[];
      meta: { total: number };
    };
    expect(freeBody.meta.total).toBe(1);
    expect(freeBody.data[0]).toMatchObject({
      id: fixture.orderId,
      pickup: 'Москва, склад 1',
      destination: 'Москва, зал А',
      deadline: expect.any(String),
      parcelCount: 2,
      version: 3,
    });
    for (const hidden of [
      'revisionId',
      'requestId',
      'supplierId',
      'courierId',
      'status',
      'createdAt',
      'lines',
      'total',
      'delivery',
    ]) {
      expect(freeBody.data[0]).not.toHaveProperty(hidden);
    }
    expect(JSON.stringify(freeBody.data[0])).not.toContain('100.00');

    const bySupplier = await authed('get', '/api/orders/free', courierToken).query({
      q: 'Поставщик Т17',
    });
    expect(bySupplier.status).toBe(200);
    expect((bySupplier.body as { meta: { total: number } }).meta.total).toBe(0);

    // Закупщик и поставщик видят посылки заказа.
    const parcels = await authed('get', `/api/orders/${fixture.orderId}/parcels`, purchaserToken);
    expect(parcels.status).toBe(200);
    expect(dataOf<ParcelBody[]>(parcels)).toHaveLength(2);
  });

  it('T18: two couriers claim the same READY order concurrently: one 200 and one 409', async () => {
    const organizer = await createUser('org-t18@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t18@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t18@test.local', 'Поставщик Т18');
    const courierA = await createUser('cour-a-t18@test.local', 'COURIER');
    const courierB = await createUser('cour-b-t18@test.local', 'COURIER');
    const supplierToken = await login(supplier.email);
    const tokenA = await login(courierA.email);
    const tokenB = await login(courierB.email);
    const fixture = await createPaidOrder(organizer, purchaser, supplier);

    expect(
      (
        await authed('post', `/api/orders/${fixture.orderId}/pack`, supplierToken).send({
          version: 1,
        })
      ).status,
    ).toBe(200);
    const ready = await authed('post', `/api/orders/${fixture.orderId}/ready`, supplierToken).send({
      version: 2,
      parcels: [{ lines: [{ orderLineId: fixture.orderLineId, quantity: '5.000' }] }],
    });
    expect(ready.status).toBe(200);
    const readyOrder = dataOf<OrderBody>(ready);

    const [first, second] = await Promise.all([
      authed('post', `/api/orders/${fixture.orderId}/claim`, tokenA).send({
        version: readyOrder.version,
      }),
      authed('post', `/api/orders/${fixture.orderId}/claim`, tokenB).send({
        version: readyOrder.version,
      }),
    ]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const winner = first.status === 200 ? first : second;
    const loser = first.status === 409 ? first : second;
    expect(errorCode(loser)).toBe('ALREADY_CLAIMED');
    const claimed = dataOf<OrderBody>(winner);
    expect(claimed.courierId === courierA.id || claimed.courierId === courierB.id).toBe(true);
    expect(claimed).not.toHaveProperty('total');
    expect(claimed).not.toHaveProperty('delivery');
    expect(claimed.lines[0]).not.toHaveProperty('price');

    const stored = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: fixture.orderId },
      select: { courierId: true, version: true, status: true },
    });
    expect(stored.courierId).toBe(claimed.courierId);
    expect(stored.version).toBe(readyOrder.version + 1);
    expect(stored.status).toBe('READY');

    const free = await authed('get', '/api/orders/free', tokenA);
    expect((free.body as { meta: { total: number } }).meta.total).toBe(0);
  });

  it('releases before first pickup, builds the route and marks pickup with status recalculation', async () => {
    const organizer = await createUser('org-flow@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-flow@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-flow@test.local', 'Поставщик Flow');
    const courier = await createUser('cour-flow@test.local', 'COURIER');
    const supplierToken = await login(supplier.email);
    const courierToken = await login(courier.email);
    const fixture = await createPaidOrder(organizer, purchaser, supplier);

    await authed('post', `/api/orders/${fixture.orderId}/pack`, supplierToken).send({ version: 1 });
    const ready = await authed('post', `/api/orders/${fixture.orderId}/ready`, supplierToken).send({
      version: 2,
      parcels: [
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '2.000' }] },
        { lines: [{ orderLineId: fixture.orderLineId, quantity: '3.000' }] },
      ],
    });
    const readyOrder = dataOf<OrderBody>(ready);
    const claim = await authed('post', `/api/orders/${fixture.orderId}/claim`, courierToken).send({
      version: readyOrder.version,
    });
    expect(claim.status).toBe(200);
    const claimedVersion = dataOf<OrderBody>(claim).version;

    const route = await authed('get', '/api/deliveries/route', courierToken);
    expect(route.status).toBe(200);
    const stops = dataOf<{
      stops: {
        orderId: string;
        parcelIds: string[];
        kind: string;
        address: string;
        deadline: string;
      }[];
    }>(route).stops;
    expect(stops).toHaveLength(2);
    expect(stops[0]).toMatchObject({
      orderId: fixture.orderId,
      kind: 'PICKUP',
      address: 'Москва, склад 1',
    });
    expect(stops[0]?.parcelIds).toHaveLength(2);
    expect(stops[1]).toMatchObject({
      orderId: fixture.orderId,
      kind: 'DELIVERY',
      address: 'Москва, зал А',
    });

    const released = await authed(
      'post',
      `/api/orders/${fixture.orderId}/release`,
      courierToken,
    ).send({ version: claimedVersion });
    expect(released.status).toBe(200);
    expect(dataOf<{ ok: boolean }>(released)).toEqual({ ok: true });

    const reclaimed = await authed(
      'post',
      `/api/orders/${fixture.orderId}/claim`,
      courierToken,
    ).send({ version: claimedVersion + 1 });
    expect(reclaimed.status).toBe(200);
    const parcels = dataOf<OrderBody>(ready).parcels ?? [];
    const parcel = parcels[0];
    expect(parcel).toBeDefined();
    if (parcel === undefined) return;

    const pickup = await authed('post', `/api/parcels/${parcel.id}/pickup`, courierToken).send({
      version: parcel.version,
    });
    expect(pickup.status).toBe(200);
    expect(dataOf<ParcelBody>(pickup)).toMatchObject({ status: 'PICKED_UP', version: 2 });

    const releaseAfterPickup = await authed(
      'post',
      `/api/orders/${fixture.orderId}/release`,
      courierToken,
    ).send({ version: claimedVersion + 2 });
    expect(releaseAfterPickup.status).toBe(409);
    expect(errorCode(releaseAfterPickup)).toBe('INVALID_STATE');

    const order = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: fixture.orderId },
      select: { status: true },
    });
    expect(order.status).toBe('IN_DELIVERY');
    const request = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: fixture.requestId },
      select: { status: true },
    });
    expect(request.status).toBe('IN_DELIVERY');
  });
});
