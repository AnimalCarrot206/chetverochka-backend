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
  const body = response.body as { data: { accessToken: string } };
  return body.data.accessToken;
}

function errorCode(response: request.Response): string {
  return (response.body as { error: { code: string } }).error.code;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function dataOf<T>(response: request.Response): T {
  return (response.body as { data: T }).data;
}

interface ItemBody {
  id: string;
  name: string;
}

interface InvitationBody {
  id: string;
  supplierId: string;
  status: string;
  version: number;
  offers: { id: string; itemId: string; price: string }[];
}

interface SnapshotBody {
  requestId: string;
  round: number;
  deadline: string;
  budgetLimit: string;
  groups: {
    supplierId: string;
    supplierName: string;
    pickup: string;
    delivery: string;
    supplyAt: string | null;
    terms: string | null;
    lines: {
      itemId: string;
      offerId: string;
      name: string;
      details: string | null;
      unitCode: string;
      quantity: string;
      price: string;
      subtotal: string;
    }[];
    total: string;
  }[];
  total: string;
}

interface EstimateBody {
  snapshot: SnapshotBody;
  total: string;
  requestLimit: string;
  requestRemaining: string;
  requestExceeded: boolean;
  eventLimit: string;
  eventCommitted: string;
  eventRequired: string;
  eventRemaining: string;
  remaining: string;
  eventExceeded: boolean;
  complete: boolean;
  missingItemIds: string[];
}

interface RevisionBody {
  id: string;
  requestId: string;
  number: number;
  snapshot: SnapshotBody;
  total: string;
  authorId: string;
  decisions: { kind: string; actorId: string; reason: string | null; createdAt: string }[];
}

describe('Estimate, comparison and revisions', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitPieceId: string;
  let unitKgId: string;
  let categoryId: string;

  async function createUser(email: string, role: Role): Promise<{ id: string; email: string }> {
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
    pickupAddress = 'Москва, склад 1',
  ): Promise<{ userId: string; supplierId: string; email: string }> {
    const user = await createUser(email, 'SUPPLIER');
    const supplier = await prisma.supplier.create({
      data: { userId: user.id, name, pickupAddress },
      select: { id: true },
    });
    return { userId: user.id, supplierId: supplier.id, email: user.email };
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

  function deadlineIso(): string {
    return new Date(Date.now() + 20 * 86_400_000).toISOString();
  }

  function expiresIso(): string {
    return new Date(Date.now() + 3 * 86_400_000).toISOString();
  }

  function supplyIso(): string {
    return new Date(Date.now() + 10 * 86_400_000).toISOString();
  }

  interface RequestSetup {
    requestId: string;
    organizerToken: string;
    purchaserToken: string;
    otherPurchaserToken: string;
    requestVersion: number;
    items: ItemBody[];
    organizerId: string;
  }

  async function setupRequest(options: {
    budgetLimit: string;
    eventBudget: string;
    items: { name: string; unitId: string; quantity: string; details?: string }[];
  }): Promise<RequestSetup> {
    const organizer = await createUser('organizer@review.test', 'ORGANIZER');
    await createUser('other-org@review.test', 'ORGANIZER');
    const purchaser = await createUser('purchaser@review.test', 'PURCHASER');
    const otherPurchaser = await createUser('purchaser2@review.test', 'PURCHASER');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const otherPurchaserToken = await login(otherPurchaser.email);

    const event = await authed('post', '/api/events', organizerToken).send({
      name: 'Мероприятие для сметы',
      type: 'Конференция',
      location: 'Москва',
      startAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      endAt: new Date(Date.now() + 40 * 86_400_000).toISOString(),
      budget: options.eventBudget,
    });
    expect(event.status).toBe(201);
    const eventId = dataOf<{ id: string }>(event).id;

    const draft = await authed('post', '/api/requests', organizerToken).send({
      eventId,
      title: 'Закупка посуды',
      deadline: deadlineIso(),
      budgetLimit: options.budgetLimit,
    });
    expect(draft.status).toBe(201);
    const requestId = dataOf<{ id: string; version: number }>(draft).id;
    let version = dataOf<{ version: number }>(draft).version;
    const items: ItemBody[] = [];
    for (const item of options.items) {
      const added = await authed('post', `/api/requests/${requestId}/items`, organizerToken).send({
        version,
        name: item.name,
        categoryId,
        unitId: item.unitId,
        quantity: item.quantity,
        ...(item.details === undefined ? {} : { details: item.details }),
      });
      expect(added.status).toBe(201);
      const body = dataOf<{ version: number; items: ItemBody[] }>(added);
      version = body.version;
      const created = body.items.find((candidate) => candidate.name === item.name);
      if (created === undefined) {
        throw new Error('Item was not created');
      }
      items.push(created);
    }
    const submitted = await authed(
      'post',
      `/api/requests/${requestId}/submit`,
      organizerToken,
    ).send({ version });
    expect(submitted.status).toBe(200);
    version = dataOf<{ version: number }>(submitted).version;
    const claimed = await authed('post', `/api/requests/${requestId}/claim`, purchaserToken).send({
      version,
    });
    expect(claimed.status).toBe(200);
    version = dataOf<{ version: number }>(claimed).version;

    return {
      requestId,
      organizerToken,
      purchaserToken,
      otherPurchaserToken,
      requestVersion: version,
      items,
      organizerId: organizer.id,
    };
  }

  async function inviteAndAnswer(params: {
    setup: RequestSetup;
    suppliers: { supplierId: string; email: string }[];
    linesBySupplier: Record<string, { itemId: string; price: string }[]>;
    deliveryBySupplier: Record<string, string>;
    termsBySupplier?: Record<string, string>;
  }): Promise<{ invitations: InvitationBody[]; requestVersion: number }> {
    const created = await authed(
      'post',
      `/api/requests/${params.setup.requestId}/invitations`,
      params.setup.purchaserToken,
    ).send({
      version: params.setup.requestVersion,
      supplierIds: params.suppliers.map((supplier) => supplier.supplierId),
      expiresAt: expiresIso(),
    });
    expect(created.status).toBe(201);
    const createdData = dataOf<{ requestVersion: number; invitations: InvitationBody[] }>(created);
    const answered: InvitationBody[] = [];
    for (const supplier of params.suppliers) {
      const invitation = createdData.invitations.find(
        (candidate) => candidate.supplierId === supplier.supplierId,
      );
      if (invitation === undefined) {
        throw new Error('Invitation was not created');
      }
      const token = await login(supplier.email);
      const lines = params.linesBySupplier[supplier.supplierId] ?? [];
      const response = await authed(
        'post',
        `/api/invitations/${invitation.id}/respond`,
        token,
      ).send({
        version: invitation.version,
        lines,
        delivery: params.deliveryBySupplier[supplier.supplierId] ?? '0.00',
        supplyAt: supplyIso(),
        ...(params.termsBySupplier?.[supplier.supplierId] === undefined
          ? {}
          : { terms: params.termsBySupplier[supplier.supplierId] }),
      });
      expect(response.status).toBe(200);
      answered.push(dataOf<InvitationBody>(response));
    }
    return { invitations: answered, requestVersion: createdData.requestVersion };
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
    const piece = await prisma.unit.create({
      data: { code: 'шт', name: 'Штука', fractional: false },
    });
    const kg = await prisma.unit.create({
      data: { code: 'кг', name: 'Килограмм', fractional: true },
    });
    const category = await prisma.category.create({ data: { name: 'Посуда' } });
    unitPieceId = piece.id;
    unitKgId = kg.id;
    categoryId = category.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('T09: builds comparison, calculates 936.50 with 63.50 remaining and rejects incomplete review with 422', async () => {
    const setup = await setupRequest({
      budgetLimit: '1000.00',
      eventBudget: '1000.00',
      items: [
        { name: 'Стаканы', unitId: unitPieceId, quantity: '3' },
        { name: 'Салфетки', unitId: unitPieceId, quantity: '2' },
        { name: 'Пакеты', unitId: unitPieceId, quantity: '1' },
      ],
    });
    const [glasses, napkins, bags] = setup.items;
    if (glasses === undefined || napkins === undefined || bags === undefined) {
      throw new Error('Items were not created');
    }
    const supplierA = await createSupplier('supplier-a@review.test', 'Поставщик А');
    const supplierB = await createSupplier(
      'supplier-b@review.test',
      'Поставщик Б',
      'Москва, склад 2',
    );
    const supplierAToken = await login(supplierA.email);
    const { invitations, requestVersion } = await inviteAndAnswer({
      setup,
      suppliers: [
        { supplierId: supplierA.supplierId, email: supplierA.email },
        { supplierId: supplierB.supplierId, email: supplierB.email },
      ],
      linesBySupplier: {
        [supplierA.supplierId]: [
          { itemId: glasses.id, price: '125.50' },
          { itemId: napkins.id, price: '80.00' },
        ],
        [supplierB.supplierId]: [
          { itemId: glasses.id, price: '300.00' },
          { itemId: bags.id, price: '250.00' },
        ],
      },
      deliveryBySupplier: {
        [supplierA.supplierId]: '100.00',
        [supplierB.supplierId]: '50.00',
      },
      termsBySupplier: {
        [supplierA.supplierId]: 'Самовывоз',
      },
    });
    expect(requestVersion).toBe(setup.requestVersion + 1);
    const inviteA = invitations.find((item) => item.supplierId === supplierA.supplierId);
    const inviteB = invitations.find((item) => item.supplierId === supplierB.supplierId);
    if (inviteA === undefined || inviteB === undefined) {
      throw new Error('Invitations were not answered');
    }
    const offerGlassesA = inviteA.offers.find((offer) => offer.itemId === glasses.id);
    const offerNapkinsA = inviteA.offers.find((offer) => offer.itemId === napkins.id);
    const offerBagsB = inviteB.offers.find((offer) => offer.itemId === bags.id);
    if (offerGlassesA === undefined || offerNapkinsA === undefined || offerBagsB === undefined) {
      throw new Error('Offers were not created');
    }

    const comparison = await authed(
      'get',
      `/api/requests/${setup.requestId}/comparison`,
      setup.purchaserToken,
    );
    expect(comparison.status).toBe(200);
    const comparisonData = dataOf<{
      requestId: string;
      version: number;
      round: number;
      items: {
        itemId: string;
        name: string;
        minPrice: string | null;
        offers: {
          offerId: string;
          supplierId: string;
          name: string;
          price: string;
          subtotal: string;
          delivery: string;
          isMin: boolean;
        }[];
      }[];
    }>(comparison);
    expect(comparisonData.requestId).toBe(setup.requestId);
    expect(comparisonData.version).toBe(requestVersion);
    expect(comparisonData.items).toHaveLength(3);
    const glassesRow = comparisonData.items.find((item) => item.itemId === glasses.id);
    expect(glassesRow?.minPrice).toBe('125.50');
    expect(glassesRow?.offers).toHaveLength(2);
    const glassesA = glassesRow?.offers.find((offer) => offer.offerId === offerGlassesA.id);
    expect(glassesA).toMatchObject({
      supplierId: supplierA.supplierId,
      price: '125.50',
      subtotal: '376.50',
      delivery: '100.00',
      isMin: true,
    });
    const glassesB = glassesRow?.offers.find((offer) => offer.supplierId === supplierB.supplierId);
    expect(glassesB).toMatchObject({ price: '300.00', subtotal: '900.00', isMin: false });
    const napkinsRow = comparisonData.items.find((item) => item.itemId === napkins.id);
    expect(napkinsRow?.offers[0]).toMatchObject({ price: '80.00', subtotal: '160.00' });
    const bagsRow = comparisonData.items.find((item) => item.itemId === bags.id);
    expect(bagsRow?.offers[0]).toMatchObject({
      price: '250.00',
      subtotal: '250.00',
      delivery: '50.00',
      isMin: true,
    });

    // Организатор своей заявки видит сравнение, чужой закупщик — 404, поставщик — 403.
    expect(
      (await authed('get', `/api/requests/${setup.requestId}/comparison`, setup.organizerToken))
        .status,
    ).toBe(200);
    expect(
      (
        await authed(
          'get',
          `/api/requests/${setup.requestId}/comparison`,
          setup.otherPurchaserToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (await authed('get', `/api/requests/${setup.requestId}/comparison`, supplierAToken)).status,
    ).toBe(403);

    const selectedOfferIds = [offerGlassesA.id, offerNapkinsA.id, offerBagsB.id];
    const estimate = await authed(
      'post',
      `/api/requests/${setup.requestId}/estimate`,
      setup.purchaserToken,
    ).send({ offerIds: selectedOfferIds });
    expect(estimate.status).toBe(200);
    const estimateData = dataOf<EstimateBody>(estimate);
    expect(estimateData.total).toBe('936.50');
    expect(estimateData.remaining).toBe('63.50');
    expect(estimateData.eventRemaining).toBe('63.50');
    expect(estimateData.requestRemaining).toBe('63.50');
    expect(estimateData.requestLimit).toBe('1000.00');
    expect(estimateData.eventLimit).toBe('1000.00');
    expect(estimateData.eventCommitted).toBe('0.00');
    expect(estimateData.eventRequired).toBe('936.50');
    expect(estimateData.requestExceeded).toBe(false);
    expect(estimateData.eventExceeded).toBe(false);
    expect(estimateData.complete).toBe(true);
    expect(estimateData.missingItemIds).toEqual([]);
    expect(estimateData.snapshot).toMatchObject({
      requestId: setup.requestId,
      round: 1,
      budgetLimit: '1000.00',
      total: '936.50',
    });
    expect(estimateData.snapshot.groups).toHaveLength(2);
    const groupA = estimateData.snapshot.groups.find(
      (group) => group.supplierId === supplierA.supplierId,
    );
    const groupB = estimateData.snapshot.groups.find(
      (group) => group.supplierId === supplierB.supplierId,
    );
    expect(groupA?.total).toBe('636.50');
    expect(groupA?.delivery).toBe('100.00');
    expect(groupA?.supplierName).toBe('Поставщик А');
    expect(groupA?.pickup).toBe('Москва, склад 1');
    expect(groupA?.lines).toHaveLength(2);
    expect(groupB?.total).toBe('300.00');
    expect(groupB?.delivery).toBe('50.00');
    expect(groupB?.lines).toHaveLength(1);
    expect(groupB?.lines[0]).toMatchObject({
      itemId: bags.id,
      offerId: offerBagsB.id,
      quantity: '1.000',
      price: '250.00',
      subtotal: '250.00',
      unitCode: 'шт',
    });

    // Estimate не пишет в БД: версий нет, заявка и приглашения не изменились.
    expect(await prisma.revision.count({ where: { requestId: setup.requestId } })).toBe(0);
    const unchanged = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: setup.requestId },
      select: { status: true, version: true, revisionNo: true },
    });
    expect(unchanged).toEqual({ status: 'COLLECTING', version: requestVersion, revisionNo: 0 });
    expect(await prisma.notification.count({ where: { type: 'review.submitted' } })).toBe(0);

    // Частичный расчёт показывает неполное покрытие.
    const partial = await authed(
      'post',
      `/api/requests/${setup.requestId}/estimate`,
      setup.purchaserToken,
    ).send({ offerIds: [offerGlassesA.id, offerNapkinsA.id] });
    expect(partial.status).toBe(200);
    const partialData = dataOf<EstimateBody>(partial);
    expect(partialData.total).toBe('636.50');
    expect(partialData.complete).toBe(false);
    expect(partialData.missingItemIds).toEqual([bags.id]);

    // Отправка на согласование без позиции «Пакеты» — 422 INCOMPLETE_OFFERS.
    const incomplete = await authed(
      'post',
      `/api/requests/${setup.requestId}/review`,
      setup.purchaserToken,
    ).send({ version: requestVersion, offerIds: [offerGlassesA.id, offerNapkinsA.id] });
    expect(incomplete.status).toBe(422);
    expect(errorCode(incomplete)).toBe('INCOMPLETE_OFFERS');
    expect(await prisma.revision.count({ where: { requestId: setup.requestId } })).toBe(0);
    expect(
      await prisma.purchaseRequest.findUniqueOrThrow({
        where: { id: setup.requestId },
        select: { status: true },
      }),
    ).toEqual({ status: 'COLLECTING' });

    // Полная отправка создаёт Revision №1 и переводит заявку в REVIEW.
    const reviewed = await authed(
      'post',
      `/api/requests/${setup.requestId}/review`,
      setup.purchaserToken,
    ).send({ version: requestVersion, offerIds: selectedOfferIds });
    expect(reviewed.status).toBe(201);
    const reviewData = dataOf<{
      revision: RevisionBody;
      request: { status: string; revisionNo: number; version: number };
    }>(reviewed);
    expect(reviewData.revision.number).toBe(1);
    expect(reviewData.revision.total).toBe('936.50');
    expect(reviewData.revision.snapshot).toEqual(estimateData.snapshot);
    expect(reviewData.revision.decisions).toEqual([]);
    expect(reviewData.request).toMatchObject({
      status: 'REVIEW',
      revisionNo: 1,
      version: requestVersion + 1,
    });
    const storedRevision = await prisma.revision.findUniqueOrThrow({
      where: { id: reviewData.revision.id },
      select: { total: true, number: true },
    });
    expect(storedRevision.total.toFixed(2)).toBe('936.50');
    expect(storedRevision.number).toBe(1);
    const notification = await prisma.notification.findFirst({
      where: { userId: setup.organizerId, type: 'review.submitted' },
      select: { path: true, text: true },
    });
    expect(notification?.path).toBe(`/requests/${setup.requestId}/review`);
    expect(notification?.text).toContain('936.50');

    const revisions = await authed(
      'get',
      `/api/requests/${setup.requestId}/revisions`,
      setup.organizerToken,
    );
    expect(revisions.status).toBe(200);
    const revisionsData = dataOf<RevisionBody[]>(revisions);
    expect(revisionsData).toHaveLength(1);
    expect(revisionsData[0]?.number).toBe(1);
    const detail = await authed(
      'get',
      `/api/requests/${setup.requestId}/revisions/${reviewData.revision.id}`,
      setup.purchaserToken,
    );
    expect(detail.status).toBe(200);
    expect(dataOf<RevisionBody>(detail).total).toBe('936.50');
    expect(
      (
        await authed(
          'get',
          `/api/requests/${setup.requestId}/revisions/${reviewData.revision.id}`,
          setup.otherPurchaserToken,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await authed(
          'get',
          `/api/requests/${setup.requestId}/revisions/${reviewData.revision.id}`,
          supplierAToken,
        )
      ).status,
    ).toBe(403);
  });

  it('T10: rounds 0.125 kg * 10.04 to 1.26 HALF_UP in estimate and revision snapshot', async () => {
    const setup = await setupRequest({
      budgetLimit: '1000.00',
      eventBudget: '1000.00',
      items: [{ name: 'Специи', unitId: unitKgId, quantity: '0.125' }],
    });
    const [spices] = setup.items;
    if (spices === undefined) {
      throw new Error('Item was not created');
    }
    const supplier = await createSupplier('supplier-round@review.test', 'Поставщик Округление');
    const { invitations, requestVersion } = await inviteAndAnswer({
      setup,
      suppliers: [{ supplierId: supplier.supplierId, email: supplier.email }],
      linesBySupplier: {
        [supplier.supplierId]: [{ itemId: spices.id, price: '10.04' }],
      },
      deliveryBySupplier: { [supplier.supplierId]: '0.00' },
    });
    const invitation = invitations[0];
    const offer = invitation?.offers[0];
    if (offer === undefined) {
      throw new Error('Offer was not created');
    }

    const estimate = await authed(
      'post',
      `/api/requests/${setup.requestId}/estimate`,
      setup.purchaserToken,
    ).send({ offerIds: [offer.id] });
    expect(estimate.status).toBe(200);
    const estimateData = dataOf<EstimateBody>(estimate);
    expect(estimateData.total).toBe('1.26');
    expect(estimateData.snapshot.total).toBe('1.26');
    expect(estimateData.snapshot.groups[0]?.lines[0]).toMatchObject({
      quantity: '0.125',
      unitCode: 'кг',
      price: '10.04',
      subtotal: '1.26',
    });
    expect(estimateData.complete).toBe(true);

    const reviewed = await authed(
      'post',
      `/api/requests/${setup.requestId}/review`,
      setup.purchaserToken,
    ).send({ version: requestVersion, offerIds: [offer.id] });
    expect(reviewed.status).toBe(201);
    const reviewData = dataOf<{ revision: RevisionBody }>(reviewed);
    expect(reviewData.revision.total).toBe('1.26');
    expect(reviewData.revision.snapshot.groups[0]?.lines[0]?.subtotal).toBe('1.26');
  });
});
