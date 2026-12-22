import { randomUUID } from 'node:crypto';
import { execSync } from 'node:child_process';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { configureApp } from '../../src/app.setup.js';
import { Prisma, type PrismaClient, type Role } from '../../src/generated/prisma/client.js';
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

interface IssueBody {
  id: string;
  parcelId: string;
  kind: string;
  comment: string;
  resolution: string | null;
  resolvedAt: string | null;
}

interface ParcelBody {
  id: string;
  orderId: string;
  number: number;
  status: string;
  version: number;
  deliveredAt: string | null;
  acceptedAt: string | null;
  acceptedById: string | null;
  issues: IssueBody[];
}

interface OrderBody {
  id: string;
  status: string;
  version: number;
  parcels?: ParcelBody[];
}

interface SupplierRef {
  user: UserRef;
  supplierId: string;
  name: string;
}

interface OrderFixture {
  orderId: string;
  orderLineId: string;
  amount: string;
}

describe('Deliveries: acceptance, issues, resolution and archive (T19-T21)', () => {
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

  async function createSupplier(email: string, name: string): Promise<SupplierRef> {
    const user = await createUser(email, 'SUPPLIER');
    const supplier = await prisma.supplier.create({
      data: { userId: user.id, name, pickupAddress: 'Москва, склад 1' },
      select: { id: true },
    });
    return { user, supplierId: supplier.id, name };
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

  async function createRequestWithOrders(
    organizer: UserRef,
    purchaser: UserRef,
    suppliers: readonly SupplierRef[],
    options: { quantity?: string; auditHistory?: boolean } = {},
  ): Promise<{ requestId: string; orders: OrderFixture[] }> {
    const quantity = options.quantity ?? '5.000';
    const event = await prisma.event.create({
      data: {
        organizerId: organizer.id,
        name: 'Мероприятие приёмки',
        type: 'Конференция',
        location: 'Москва, зал А',
        startAt: new Date(Date.now() + 10 * 86_400_000),
        endAt: new Date(Date.now() + 30 * 86_400_000),
        budget: '50000.00',
      },
      select: { id: true },
    });
    const requestRow = await prisma.purchaseRequest.create({
      data: {
        eventId: event.id,
        purchaserId: purchaser.id,
        title: 'Закупка для приёмки',
        deadline: new Date(Date.now() + 15 * 86_400_000),
        budgetLimit: '10000.00',
        status: 'ORDERED',
        revisionNo: 1,
        committed: '1000.00',
      },
      select: { id: true },
    });
    const revision = await prisma.revision.create({
      data: {
        requestId: requestRow.id,
        number: 1,
        authorId: purchaser.id,
        snapshot: {},
        total: '1000.00',
      },
      select: { id: true },
    });
    const item = await prisma.item.create({
      data: {
        requestId: requestRow.id,
        name: 'Стаканы',
        categoryId,
        unitId,
        quantity: new Prisma.Decimal(quantity).times(suppliers.length),
      },
      select: { id: true },
    });
    if (options.auditHistory === true) {
      await prisma.auditLog.create({
        data: {
          actorId: purchaser.id,
          entity: 'PurchaseRequest',
          entityId: requestRow.id,
          action: 'orders.created',
          changes: { count: suppliers.length },
          traceId: 'fixture',
        },
      });
    }

    const orders: OrderFixture[] = [];
    for (const supplier of suppliers) {
      const invitation = await prisma.invitation.create({
        data: {
          requestId: requestRow.id,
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
          courierId: null,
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
      await prisma.payment.create({
        data: {
          orderId: order.id,
          actorId: organizer.id,
          amount: '600.00',
          requestKey: randomUUID(),
        },
      });
      orders.push({
        orderId: order.id,
        orderLineId: order.lines[0]?.id ?? '',
        amount: '600.00',
      });
    }
    return { requestId: requestRow.id, orders };
  }

  async function advanceToDelivered(
    fixture: OrderFixture,
    supplierEmail: string,
    courierEmail: string,
    parts: readonly string[],
  ): Promise<ParcelBody[]> {
    const supplierToken = await login(supplierEmail);
    const courierToken = await login(courierEmail);
    const pack = await authed('post', `/api/orders/${fixture.orderId}/pack`, supplierToken).send({
      version: 1,
    });
    expect(pack.status).toBe(200);
    const ready = await authed('post', `/api/orders/${fixture.orderId}/ready`, supplierToken).send({
      version: 2,
      parcels: parts.map((quantity) => ({
        lines: [{ orderLineId: fixture.orderLineId, quantity }],
      })),
    });
    expect(ready.status).toBe(200);
    const readyOrder = dataOf<OrderBody>(ready);
    const claim = await authed('post', `/api/orders/${fixture.orderId}/claim`, courierToken).send({
      version: readyOrder.version,
    });
    expect(claim.status).toBe(200);
    const parcels = readyOrder.parcels ?? [];
    const delivered: ParcelBody[] = [];
    for (const parcel of parcels) {
      const pickup = await authed('post', `/api/parcels/${parcel.id}/pickup`, courierToken).send({
        version: parcel.version,
      });
      expect(pickup.status).toBe(200);
      const picked = dataOf<ParcelBody>(pickup);
      const deliver = await authed('post', `/api/parcels/${parcel.id}/deliver`, courierToken).send({
        version: picked.version,
      });
      expect(deliver.status).toBe(200);
      const deliveredParcel = dataOf<ParcelBody>(deliver);
      expect(deliveredParcel.status).toBe('DELIVERED');
      expect(deliveredParcel.deliveredAt).not.toBeNull();
      delivered.push(deliveredParcel);
    }
    return delivered;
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

  it('T19: accepted + damaged parcels -> PARTIAL; resolve and re-accept needed before closing', async () => {
    const organizer = await createUser('org-t19@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t19@test.local', 'PURCHASER');
    const otherPurchaser = await createUser('pur-other-t19@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t19@test.local', 'Поставщик Т19');
    const courier = await createUser('cour-t19@test.local', 'COURIER');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const otherPurchaserToken = await login(otherPurchaser.email);
    const supplierToken = await login(supplier.user.email);

    const setup = await createRequestWithOrders(organizer, purchaser, [supplier]);
    const fixture = setup.orders[0];
    expect(fixture).toBeDefined();
    if (fixture === undefined) return;

    const delivered = await advanceToDelivered(fixture, supplier.user.email, courier.email, [
      '2.000',
      '3.000',
    ]);
    expect(delivered).toHaveLength(2);
    const first = delivered[0];
    const second = delivered[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;

    // Поставщик не может принимать посылки.
    const supplierAccept = await authed(
      'post',
      `/api/parcels/${first.id}/accept`,
      supplierToken,
    ).send({ version: first.version });
    expect(supplierAccept.status).toBe(403);
    expect(errorCode(supplierAccept)).toBe('FORBIDDEN');

    const accept = await authed('post', `/api/parcels/${first.id}/accept`, organizerToken).send({
      version: first.version,
    });
    expect(accept.status).toBe(200);
    const accepted = dataOf<ParcelBody>(accept);
    expect(accepted).toMatchObject({
      status: 'ACCEPTED',
      acceptedById: organizer.id,
      version: first.version + 1,
    });
    expect(accepted.acceptedAt).not.toBeNull();

    const issue = await authed('post', `/api/parcels/${second.id}/issues`, organizerToken).send({
      version: second.version,
      kind: 'DAMAGED',
      comment: 'Повреждена упаковка',
    });
    expect(issue.status).toBe(201);
    const damaged = dataOf<ParcelBody>(issue);
    expect(damaged.status).toBe('ISSUE');
    expect(damaged.issues).toHaveLength(1);
    expect(damaged.issues[0]).toMatchObject({
      kind: 'DAMAGED',
      comment: 'Повреждена упаковка',
      resolution: null,
      resolvedAt: null,
    });
    const issueId = damaged.issues[0]?.id ?? '';
    expect(issueId).not.toBe('');

    let requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('PARTIAL');
    const orderRow = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: fixture.orderId },
      select: { status: true },
    });
    expect(orderRow.status).toBe('DELIVERED');
    expect(await prisma.notification.count({ where: { type: 'parcel.issue' } })).toBe(1);

    // Дублирующая проблема и закрытие заявки до решения запрещены.
    const duplicateIssue = await authed(
      'post',
      `/api/parcels/${second.id}/issues`,
      organizerToken,
    ).send({ version: damaged.version, kind: 'SHORTAGE', comment: 'Ещё одна проблема' });
    expect(duplicateIssue.status).toBe(409);
    expect(errorCode(duplicateIssue)).toBe('INVALID_STATE');

    const closeTooEarly = await authed(
      'post',
      `/api/requests/${setup.requestId}/archive`,
      organizerToken,
    ).send({ version: requestRow.version });
    expect(closeTooEarly.status).toBe(409);
    expect(errorCode(closeTooEarly)).toBe('INVALID_STATE');

    // Урегулирование фиксирует только назначенный закупщик.
    const foreignResolve = await authed(
      'post',
      `/api/issues/${issueId}/resolve`,
      otherPurchaserToken,
    ).send({ version: damaged.version, resolution: 'Чужая попытка' });
    expect(foreignResolve.status).toBe(404);

    const resolve = await authed('post', `/api/issues/${issueId}/resolve`, purchaserToken).send({
      version: damaged.version,
      resolution: 'Поставщик заменил повреждённую позицию',
    });
    expect(resolve.status).toBe(200);
    const resolved = dataOf<ParcelBody>(resolve);
    expect(resolved.status).toBe('DELIVERED');
    expect(resolved.version).toBe(damaged.version + 1);
    expect(resolved.issues[0]).toMatchObject({
      resolution: 'Поставщик заменил повреждённую позицию',
    });
    expect(resolved.issues[0]?.resolvedAt).not.toBeNull();

    requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('PARTIAL');
    expect(await prisma.notification.count({ where: { type: 'issue.resolved' } })).toBe(1);

    const closeAfterResolveOnly = await authed(
      'post',
      `/api/requests/${setup.requestId}/archive`,
      organizerToken,
    ).send({ version: requestRow.version });
    expect(closeAfterResolveOnly.status).toBe(409);
    expect(errorCode(closeAfterResolveOnly)).toBe('INVALID_STATE');

    // Решение проблемы не подтверждает приёмку: нужна повторная приёмка.
    const reaccept = await authed('post', `/api/parcels/${second.id}/accept`, organizerToken).send({
      version: resolved.version,
    });
    expect(reaccept.status).toBe(200);
    expect(dataOf<ParcelBody>(reaccept)).toMatchObject({
      status: 'ACCEPTED',
      acceptedById: organizer.id,
    });
    requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('COMPLETED');
  });

  it('T20: accepted first order with unpacked second order keeps request not completed', async () => {
    const organizer = await createUser('org-t20@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t20@test.local', 'PURCHASER');
    const supplier1 = await createSupplier('sup1-t20@test.local', 'Поставщик 1');
    const supplier2 = await createSupplier('sup2-t20@test.local', 'Поставщик 2');
    const courier = await createUser('cour-t20@test.local', 'COURIER');
    const organizerToken = await login(organizer.email);

    const setup = await createRequestWithOrders(organizer, purchaser, [supplier1, supplier2]);
    const firstOrder = setup.orders[0];
    const secondOrder = setup.orders[1];
    expect(firstOrder).toBeDefined();
    expect(secondOrder).toBeDefined();
    if (firstOrder === undefined || secondOrder === undefined) return;

    const delivered = await advanceToDelivered(firstOrder, supplier1.user.email, courier.email, [
      '5.000',
    ]);
    const parcel = delivered[0];
    expect(parcel).toBeDefined();
    if (parcel === undefined) return;

    const accept = await authed('post', `/api/parcels/${parcel.id}/accept`, organizerToken).send({
      version: parcel.version,
    });
    expect(accept.status).toBe(200);
    expect(
      await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: firstOrder.orderId } }),
    ).toMatchObject({ status: 'ACCEPTED' });

    // Второй заказ ещё не упакован — в нём нет посылок.
    const second = await prisma.purchaseOrder.findUniqueOrThrow({
      where: { id: secondOrder.orderId },
      select: { status: true, _count: { select: { parcels: true } } },
    });
    expect(second.status).toBe('PAID');
    expect(second._count.parcels).toBe(0);

    const requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('PARTIAL');

    const archive = await authed(
      'post',
      `/api/requests/${setup.requestId}/archive`,
      organizerToken,
    ).send({ version: requestRow.version });
    expect(archive.status).toBe(409);
    expect(errorCode(archive)).toBe('INVALID_STATE');
  });

  it('T21: last acceptance completes request, manual archive keeps history and payment', async () => {
    const organizer = await createUser('org-t21@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t21@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t21@test.local', 'Поставщик Т21');
    const courier = await createUser('cour-t21@test.local', 'COURIER');
    const organizerToken = await login(organizer.email);

    const setup = await createRequestWithOrders(organizer, purchaser, [supplier], {
      auditHistory: true,
    });
    const fixture = setup.orders[0];
    expect(fixture).toBeDefined();
    if (fixture === undefined) return;

    const delivered = await advanceToDelivered(fixture, supplier.user.email, courier.email, [
      '2.000',
      '3.000',
    ]);
    const first = delivered[0];
    const second = delivered[1];
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    if (first === undefined || second === undefined) return;

    // Нельзя архивировать до последней приёмки.
    let requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('IN_DELIVERY');
    const earlyArchive = await authed(
      'post',
      `/api/requests/${setup.requestId}/archive`,
      organizerToken,
    ).send({ version: requestRow.version });
    expect(earlyArchive.status).toBe(409);

    const acceptFirst = await authed(
      'post',
      `/api/parcels/${first.id}/accept`,
      organizerToken,
    ).send({ version: first.version });
    expect(acceptFirst.status).toBe(200);
    const acceptSecond = await authed(
      'post',
      `/api/parcels/${second.id}/accept`,
      organizerToken,
    ).send({ version: second.version });
    expect(acceptSecond.status).toBe(200);

    requestRow = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true },
    });
    expect(requestRow.status).toBe('COMPLETED');
    expect(
      await prisma.purchaseOrder.findUniqueOrThrow({ where: { id: fixture.orderId } }),
    ).toMatchObject({ status: 'ACCEPTED' });
    expect(await prisma.notification.count({ where: { type: 'order.accepted' } })).toBe(2);

    // Курьер не может отмечать что-либо после завершения/архива; заявка завершена.
    const archive = await authed(
      'post',
      `/api/requests/${setup.requestId}/archive`,
      organizerToken,
    ).send({ version: requestRow.version });
    expect(archive.status).toBe(200);
    const archived = dataOf<{ status: string; version: number }>(archive);
    expect(archived).toMatchObject({ status: 'ARCHIVED', version: requestRow.version + 1 });

    const stored = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, committed: true, items: { select: { id: true } } },
    });
    expect(stored.status).toBe('ARCHIVED');
    expect(stored.committed.toFixed(2)).toBe('1000.00');
    expect(stored.items).toHaveLength(1);

    const payments = await prisma.payment.findMany({
      where: { order: { revision: { requestId: setup.requestId } } },
    });
    expect(payments).toHaveLength(1);
    expect(payments[0]?.amount.toFixed(2)).toBe('600.00');
    expect(payments[0]?.paidAt).toBeInstanceOf(Date);

    const history = await authed('get', `/api/requests/${setup.requestId}/history`, organizerToken);
    expect(history.status).toBe(200);
    const actions = dataOf<{ action: string }[]>(history).map((entry) => entry.action);
    expect(actions).toContain('orders.created');
    expect(actions).toContain('archive');

    // После архива заявка и заказ доступны для чтения.
    const orderRead = await authed('get', `/api/orders/${fixture.orderId}`, organizerToken);
    expect(orderRead.status).toBe(200);
    const parcelsRead = await authed(
      'get',
      `/api/orders/${fixture.orderId}/parcels`,
      organizerToken,
    );
    expect(parcelsRead.status).toBe(200);
    expect(dataOf<ParcelBody[]>(parcelsRead).map((parcel) => parcel.status)).toEqual([
      'ACCEPTED',
      'ACCEPTED',
    ]);
  });
});
