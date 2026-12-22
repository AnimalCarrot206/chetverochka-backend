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

function errorDetails(response: request.Response): Record<string, unknown> {
  return (response.body as { error: { details?: Record<string, unknown> } }).error.details ?? {};
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function dataOf<T>(response: request.Response): T {
  return (response.body as { data: T }).data;
}

interface UserRef {
  id: string;
  email: string;
}

interface SupplierRef extends UserRef {
  supplierId: string;
}

interface ItemBody {
  id: string;
  name: string;
}

interface RequestCardBody {
  id: string;
  status: string;
  version: number;
  revisionNo: number;
  committed: string;
  budgetLimit: string;
}

interface RevisionBody {
  id: string;
  number: number;
  total: string;
  snapshot: {
    total: string;
    groups: {
      supplierId: string;
      supplierName: string;
      pickup: string;
      delivery: string;
      lines: {
        itemId: string;
        offerId: string;
        name: string;
        unitCode: string;
        quantity: string;
        price: string;
        subtotal: string;
      }[];
      total: string;
    }[];
  };
}

interface OrderLineBody {
  id: string;
  name: string;
  unitCode: string;
  quantity: string;
  price: string;
  subtotal: string;
}

interface OrderBody {
  id: string;
  revisionId: string;
  requestId: string;
  supplierId: string;
  pickup: string;
  destination: string;
  delivery: string;
  total: string;
  status: string;
  version: number;
  paidAt: string | null;
  lines: OrderLineBody[];
}

interface ReviewedRequest {
  requestId: string;
  version: number;
  revisionNo: number;
  revision: RevisionBody;
  items: ItemBody[];
  offers: { supplierId: string; itemId: string; offerId: string; price: string }[];
}

describe('Approvals and orders', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitPieceId: string;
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
    pickupAddress: string,
  ): Promise<SupplierRef> {
    const user = await createUser(email, 'SUPPLIER');
    const supplier = await prisma.supplier.create({
      data: { userId: user.id, name, pickupAddress },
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

  async function createEvent(
    organizerToken: string,
    budget: string,
    location = 'Москва, зал А',
  ): Promise<{ id: string; version: number }> {
    const response = await authed('post', '/api/events', organizerToken).send({
      name: 'Мероприятие согласования',
      type: 'Конференция',
      location,
      startAt: new Date(Date.now() + 10 * 86_400_000).toISOString(),
      endAt: new Date(Date.now() + 40 * 86_400_000).toISOString(),
      budget,
    });
    expect(response.status).toBe(201);
    return dataOf<{ id: string; version: number }>(response);
  }

  async function createReviewedRequest(params: {
    eventId: string;
    organizerToken: string;
    purchaserToken: string;
    title: string;
    budgetLimit: string;
    items: { name: string; quantity: string }[];
    offers: {
      supplier: SupplierRef;
      delivery: string;
      prices: Record<string, string>;
    }[];
  }): Promise<ReviewedRequest> {
    const draft = await authed('post', '/api/requests', params.organizerToken).send({
      eventId: params.eventId,
      title: params.title,
      deadline: deadlineIso(),
      budgetLimit: params.budgetLimit,
    });
    expect(draft.status).toBe(201);
    const draftData = dataOf<{ id: string; version: number }>(draft);
    const requestId = draftData.id;
    let version = draftData.version;
    const items: ItemBody[] = [];
    for (const item of params.items) {
      const added = await authed(
        'post',
        `/api/requests/${requestId}/items`,
        params.organizerToken,
      ).send({
        version,
        name: item.name,
        categoryId,
        unitId: unitPieceId,
        quantity: item.quantity,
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
      params.organizerToken,
    ).send({ version });
    expect(submitted.status).toBe(200);
    version = dataOf<RequestCardBody>(submitted).version;
    const claimed = await authed(
      'post',
      `/api/requests/${requestId}/claim`,
      params.purchaserToken,
    ).send({ version });
    expect(claimed.status).toBe(200);
    version = dataOf<RequestCardBody>(claimed).version;

    const invited = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      params.purchaserToken,
    ).send({
      version,
      supplierIds: params.offers.map((offer) => offer.supplier.supplierId),
      expiresAt: expiresIso(),
    });
    expect(invited.status).toBe(201);
    const invitedData = dataOf<{
      requestVersion: number;
      invitations: {
        id: string;
        supplierId: string;
        status: string;
        version: number;
        offers: { id: string; itemId: string; price: string }[];
      }[];
    }>(invited);
    version = invitedData.requestVersion;
    const selectedOffers: { supplierId: string; itemId: string; offerId: string; price: string }[] =
      [];
    for (const option of params.offers) {
      const invitation = invitedData.invitations.find(
        (candidate) => candidate.supplierId === option.supplier.supplierId,
      );
      if (invitation === undefined) {
        throw new Error('Invitation was not created');
      }
      const lines = items
        .filter((item) => option.prices[item.name] !== undefined)
        .map((item) => ({
          itemId: item.id,
          price: option.prices[item.name] ?? '0.00',
        }));
      const supplierToken = await login(option.supplier.email);
      const responded = await authed(
        'post',
        `/api/invitations/${invitation.id}/respond`,
        supplierToken,
      ).send({
        version: invitation.version,
        lines,
        delivery: option.delivery,
        supplyAt: supplyIso(),
      });
      expect(responded.status).toBe(200);
      const respondedInvitation = dataOf<{
        supplierId: string;
        offers: { id: string; itemId: string; price: string }[];
      }>(responded);
      for (const offer of respondedInvitation.offers) {
        selectedOffers.push({
          supplierId: respondedInvitation.supplierId,
          itemId: offer.itemId,
          offerId: offer.id,
          price: offer.price,
        });
      }
    }
    // Для каждого товара выбираем предложение первого подходящего поставщика.
    const chosenOfferIds: string[] = [];
    for (const item of items) {
      const optionsForItem = selectedOffers.filter((offer) => offer.itemId === item.id);
      const chosen = optionsForItem[0];
      if (chosen === undefined) {
        throw new Error(`No offer for item ${item.name}`);
      }
      chosenOfferIds.push(chosen.offerId);
    }
    const reviewed = await authed(
      'post',
      `/api/requests/${requestId}/review`,
      params.purchaserToken,
    ).send({ version, offerIds: chosenOfferIds });
    expect(reviewed.status).toBe(201);
    const reviewedData = dataOf<{ revision: RevisionBody; request: RequestCardBody }>(reviewed);
    return {
      requestId,
      version: reviewedData.request.version,
      revisionNo: reviewedData.request.revisionNo,
      revision: reviewedData.revision,
      items,
      offers: selectedOffers,
    };
  }

  async function approveRequest(
    organizerToken: string,
    requestId: string,
    version: number,
    revisionNo: number,
    eventVersion: number,
  ): Promise<request.Response> {
    return authed('post', `/api/requests/${requestId}/approve`, organizerToken).send({
      version,
      revisionNo,
      eventVersion,
    });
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
    const category = await prisma.category.create({ data: { name: 'Посуда' } });
    unitPieceId = piece.id;
    categoryId = category.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('T11: rejects without reason with 400, then rejects with reason to REWORK keeping old revision immutable, and reopens with reserve release', async () => {
    const organizer = await createUser('org-t11@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t11@test.local', 'PURCHASER');
    const otherOrganizer = await createUser('org2-t11@test.local', 'ORGANIZER');
    const supplier = await createSupplier('sup-t11@test.local', 'Поставщик Т11', 'Склад Т11');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const otherOrganizerToken = await login(otherOrganizer.email);
    const event = await createEvent(organizerToken, '2000.00');
    const reviewed = await createReviewedRequest({
      eventId: event.id,
      organizerToken,
      purchaserToken,
      title: 'Закупка для T11',
      budgetLimit: '1000.00',
      items: [{ name: 'Стаканы', quantity: '3' }],
      offers: [{ supplier, delivery: '100.00', prices: { Стаканы: '125.50' } }],
    });
    const originalRevision = await prisma.revision.findUniqueOrThrow({
      where: { id: reviewed.revision.id },
      select: { snapshot: true, total: true, number: true },
    });
    const snapshotBefore = JSON.stringify(originalRevision.snapshot);

    // Чужой организатор не может отклонять.
    const foreignReject = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reject`,
      otherOrganizerToken,
    ).send({ version: reviewed.version, revisionNo: reviewed.revisionNo, reason: 'Чужая заявка' });
    expect(foreignReject.status).toBe(404);

    // Отказ без причины — ошибка валидации, состояние не меняется.
    const noReason = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reject`,
      organizerToken,
    ).send({ version: reviewed.version, revisionNo: reviewed.revisionNo });
    expect(noReason.status).toBe(400);
    expect(errorCode(noReason)).toBe('VALIDATION_ERROR');
    const emptyReason = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reject`,
      organizerToken,
    ).send({ version: reviewed.version, revisionNo: reviewed.revisionNo, reason: '   ' });
    expect(emptyReason.status).toBe(400);
    expect(errorCode(emptyReason)).toBe('VALIDATION_ERROR');
    expect(await prisma.decision.count()).toBe(0);

    // Отказ с причиной переводит в REWORK и пишет Decision.
    const rejected = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reject`,
      organizerToken,
    ).send({
      version: reviewed.version,
      revisionNo: reviewed.revisionNo,
      reason: 'Завышена цена на стаканы',
    });
    expect(rejected.status).toBe(200);
    const rejectedRequest = dataOf<RequestCardBody>(rejected);
    expect(rejectedRequest).toMatchObject({ status: 'REWORK', revisionNo: 1 });
    expect(rejectedRequest.version).toBe(reviewed.version + 1);
    const rejectDecision = await prisma.decision.findFirstOrThrow({
      where: { revisionId: reviewed.revision.id, kind: 'REJECT' },
      select: { reason: true, actorId: true },
    });
    expect(rejectDecision).toEqual({
      reason: 'Завышена цена на стаканы',
      actorId: organizer.id,
    });
    const revisionAfterReject = await prisma.revision.findUniqueOrThrow({
      where: { id: reviewed.revision.id },
      select: { snapshot: true, total: true, number: true },
    });
    expect(JSON.stringify(revisionAfterReject.snapshot)).toBe(snapshotBefore);
    expect(revisionAfterReject.total.toFixed(2)).toBe('476.50');
    expect(revisionAfterReject.number).toBe(1);

    // Повторная отправка создаёт новую версию сметы, старая версия и её решение неизменны.
    const reReviewed = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/review`,
      purchaserToken,
    ).send({
      version: rejectedRequest.version,
      offerIds: reviewed.revision.snapshot.groups.flatMap((group) =>
        group.lines.map((line) => line.offerId),
      ),
    });
    expect(reReviewed.status).toBe(201);
    const reReviewedData = dataOf<{ revision: RevisionBody; request: RequestCardBody }>(reReviewed);
    expect(reReviewedData.revision.number).toBe(2);
    expect(reReviewedData.request).toMatchObject({ status: 'REVIEW', revisionNo: 2 });
    expect(reReviewedData.revision.total).toBe('476.50');
    const oldRevisionStill = await prisma.revision.findUniqueOrThrow({
      where: { id: reviewed.revision.id },
      select: { snapshot: true, total: true, number: true },
    });
    expect(JSON.stringify(oldRevisionStill.snapshot)).toBe(snapshotBefore);
    expect(oldRevisionStill.total.toFixed(2)).toBe('476.50');

    // Утверждаем версию 2 и возвращаем на доработку (REOPEN) с причиной и снятием резерва.
    const approved = await approveRequest(
      organizerToken,
      reReviewedData.request.id,
      reReviewedData.request.version,
      reReviewedData.request.revisionNo,
      event.version,
    );
    expect(approved.status).toBe(200);
    const approvedRequest = dataOf<RequestCardBody>(approved);
    expect(approvedRequest).toMatchObject({
      status: 'APPROVED',
      committed: '476.50',
    });
    const versionBeforeReopen = approvedRequest.version;

    const reopenWithoutReason = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reopen`,
      organizerToken,
    ).send({ version: versionBeforeReopen });
    expect(reopenWithoutReason.status).toBe(400);
    expect(errorCode(reopenWithoutReason)).toBe('VALIDATION_ERROR');
    expect(
      await prisma.purchaseRequest.findUniqueOrThrow({
        where: { id: reviewed.requestId },
        select: { status: true, committed: true },
      }),
    ).toMatchObject({ status: 'APPROVED' });

    const reopened = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reopen`,
      organizerToken,
    ).send({ version: versionBeforeReopen, reason: 'Нужно пересмотреть выбор поставщика' });
    expect(reopened.status).toBe(200);
    const reopenedRequest = dataOf<RequestCardBody>(reopened);
    expect(reopenedRequest).toMatchObject({ status: 'REWORK', committed: '0.00' });
    expect(reopenedRequest.version).toBe(versionBeforeReopen + 1);
    const reopenDecision = await prisma.decision.findFirstOrThrow({
      where: { revisionId: reReviewedData.revision.id, kind: 'REOPEN' },
      select: { reason: true, actorId: true },
    });
    expect(reopenDecision).toEqual({
      reason: 'Нужно пересмотреть выбор поставщика',
      actorId: organizer.id,
    });
    const reopenedRevision = await prisma.revision.findUniqueOrThrow({
      where: { id: reReviewedData.revision.id },
      select: { snapshot: true, total: true, number: true },
    });
    expect(reopenedRevision.number).toBe(2);
    expect(reopenedRevision.total.toFixed(2)).toBe('476.50');

    // Повторный reopen из REWORK запрещён.
    const reopenAgain = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reopen`,
      organizerToken,
    ).send({ version: reopenedRequest.version, reason: 'Ещё раз' });
    expect(reopenAgain.status).toBe(409);
    expect(errorCode(reopenAgain)).toBe('INVALID_STATE');
  });

  it('T12: two concurrent approvals against one event budget do not allow hidden overspend', async () => {
    const organizer = await createUser('org-t12@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t12@test.local', 'PURCHASER');
    const supplier = await createSupplier('sup-t12@test.local', 'Поставщик Т12', 'Склад Т12');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const event = await createEvent(organizerToken, '1000.00');

    const first = await createReviewedRequest({
      eventId: event.id,
      organizerToken,
      purchaserToken,
      title: 'Заявка Т12 №1',
      budgetLimit: '600.00',
      items: [{ name: 'Стаканы', quantity: '1' }],
      offers: [{ supplier, delivery: '0.00', prices: { Стаканы: '600.00' } }],
    });
    const second = await createReviewedRequest({
      eventId: event.id,
      organizerToken,
      purchaserToken,
      title: 'Заявка Т12 №2',
      budgetLimit: '600.00',
      items: [{ name: 'Салфетки', quantity: '1' }],
      offers: [{ supplier, delivery: '0.00', prices: { Салфетки: '600.00' } }],
    });
    const eventBefore = await prisma.event.findUniqueOrThrow({
      where: { id: event.id },
      select: { version: true },
    });

    const [firstResult, secondResult] = await Promise.all([
      approveRequest(
        organizerToken,
        first.requestId,
        first.version,
        first.revisionNo,
        eventBefore.version,
      ),
      approveRequest(
        organizerToken,
        second.requestId,
        second.version,
        second.revisionNo,
        eventBefore.version,
      ),
    ]);
    const statuses = [firstResult.status, secondResult.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const failed = firstResult.status === 409 ? firstResult : secondResult;
    const succeeded = firstResult.status === 200 ? firstResult : secondResult;
    expect(errorCode(failed)).toBe('BUDGET_EXCEEDED');
    expect(errorDetails(failed)).toMatchObject({
      requiredRequestLimit: '600.00',
      requiredEventBudget: '1200.00',
      currentEventBudget: '1000.00',
    });
    expect(dataOf<RequestCardBody>(succeeded)).toMatchObject({
      status: 'APPROVED',
      committed: '600.00',
    });

    const failedId = firstResult.status === 409 ? first.requestId : second.requestId;
    const succeededId = firstResult.status === 200 ? first.requestId : second.requestId;
    const requestsAfterRace = await prisma.purchaseRequest.findMany({
      where: { eventId: event.id },
      select: { id: true, status: true, committed: true },
    });
    const totalCommitted = requestsAfterRace.reduce(
      (sum, row) => sum + Number(row.committed.toFixed(2)),
      0,
    );
    expect(totalCommitted).toBe(600);
    const failedRow = requestsAfterRace.find((row) => row.id === failedId);
    const succeededRow = requestsAfterRace.find((row) => row.id === succeededId);
    expect(failedRow?.status).toBe('REVIEW');
    expect(failedRow?.committed.toFixed(2)).toBe('0.00');
    expect(succeededRow?.status).toBe('APPROVED');
    expect(succeededRow?.committed.toFixed(2)).toBe('600.00');
    const eventAfterRace = await prisma.event.findUniqueOrThrow({
      where: { id: event.id },
      select: { budget: true, version: true },
    });
    expect(eventAfterRace.budget.toFixed(2)).toBe('1000.00');
    expect(eventAfterRace.version).toBe(eventBefore.version);

    // Устаревшая версия мероприятия — 409 VERSION_CONFLICT.
    const failedBeforeRetry = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: failedId },
      select: { version: true, revisionNo: true },
    });
    const stale = await approveRequest(
      organizerToken,
      failedId,
      failedBeforeRetry.version,
      failedBeforeRetry.revisionNo,
      eventBefore.version + 99,
    );
    expect(stale.status).toBe(409);
    expect(errorCode(stale)).toBe('VERSION_CONFLICT');

    // Без подтверждения повышения повторно получаем BUDGET_EXCEEDED с обеими суммами.
    const retryWithoutConfirm = await approveRequest(
      organizerToken,
      failedId,
      failedBeforeRetry.version,
      failedBeforeRetry.revisionNo,
      eventBefore.version,
    );
    expect(retryWithoutConfirm.status).toBe(409);
    expect(errorCode(retryWithoutConfirm)).toBe('BUDGET_EXCEEDED');
    expect(errorDetails(retryWithoutConfirm)).toMatchObject({
      requiredRequestLimit: '600.00',
      requiredEventBudget: '1200.00',
    });

    // Явное подтверждение с newEventBudget увеличивает бюджет и резервирует вторую сумму.
    const raised = await authed('post', `/api/requests/${failedId}/approve`, organizerToken).send({
      version: failedBeforeRetry.version,
      revisionNo: failedBeforeRetry.revisionNo,
      eventVersion: eventBefore.version,
      confirmIncrease: true,
      newBudgetLimit: '600.00',
      newEventBudget: '1200.00',
    });
    expect(raised.status).toBe(200);
    expect(dataOf<RequestCardBody>(raised)).toMatchObject({
      status: 'APPROVED',
      committed: '600.00',
    });
    const eventAfterRaise = await prisma.event.findUniqueOrThrow({
      where: { id: event.id },
      select: { budget: true, version: true },
    });
    expect(eventAfterRaise.budget.toFixed(2)).toBe('1200.00');
    expect(eventAfterRaise.version).toBe(eventBefore.version + 1);
    const committedAfterRaise = await prisma.purchaseRequest.aggregate({
      where: { eventId: event.id },
      _sum: { committed: true },
    });
    expect(committedAfterRaise._sum.committed?.toFixed(2)).toBe('1200.00');
  });

  it('T13: forbids editing approved rows and creates one order per supplier idempotently', async () => {
    const organizer = await createUser('org-t13@test.local', 'ORGANIZER');
    const purchaser = await createUser('pur-t13@test.local', 'PURCHASER');
    const otherPurchaser = await createUser('pur2-t13@test.local', 'PURCHASER');
    const supplierA = await createSupplier(
      'sup-a-t13@test.local',
      'Поставщик А',
      'Москва, склад 1',
    );
    const supplierB = await createSupplier(
      'sup-b-t13@test.local',
      'Поставщик Б',
      'Москва, склад 2',
    );
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const otherPurchaserToken = await login(otherPurchaser.email);
    const supplierAToken = await login(supplierA.email);
    const event = await createEvent(organizerToken, '2000.00', 'Москва, зал Конгресс');

    const reviewed = await createReviewedRequest({
      eventId: event.id,
      organizerToken,
      purchaserToken,
      title: 'Закупка для T13',
      budgetLimit: '1500.00',
      items: [
        { name: 'Стаканы', quantity: '3' },
        { name: 'Салфетки', quantity: '2' },
      ],
      offers: [
        { supplier: supplierA, delivery: '100.00', prices: { Стаканы: '125.50' } },
        { supplier: supplierB, delivery: '50.00', prices: { Салфетки: '250.00' } },
      ],
    });
    expect(reviewed.revision.total).toBe('1026.50');
    const approved = await approveRequest(
      organizerToken,
      reviewed.requestId,
      reviewed.version,
      reviewed.revisionNo,
      event.version,
    );
    expect(approved.status).toBe(200);
    const approvedRequest = dataOf<RequestCardBody>(approved);
    expect(approvedRequest).toMatchObject({ status: 'APPROVED', committed: '1026.50' });
    const snapshotBeforeOrders = JSON.stringify(
      (
        await prisma.revision.findUniqueOrThrow({
          where: { id: reviewed.revision.id },
          select: { snapshot: true },
        })
      ).snapshot,
    );

    // Правка утверждённых строк заявки запрещена.
    const firstItem = reviewed.items[0];
    if (firstItem === undefined) {
      throw new Error('Item was not created');
    }
    const editApprovedItem = await authed(
      'patch',
      `/api/requests/${reviewed.requestId}/items/${firstItem.id}`,
      organizerToken,
    ).send({ version: approvedRequest.version, name: 'Изменённые стаканы' });
    expect(editApprovedItem.status).toBe(409);
    expect(errorCode(editApprovedItem)).toBe('INVALID_STATE');
    const deleteApprovedItem = await authed(
      'delete',
      `/api/requests/${reviewed.requestId}/items/${firstItem.id}?version=${approvedRequest.version}`,
      organizerToken,
    );
    expect(deleteApprovedItem.status).toBe(409);
    expect(errorCode(deleteApprovedItem)).toBe('INVALID_STATE');
    const storedItem = await prisma.item.findUniqueOrThrow({
      where: { id: firstItem.id },
      select: { name: true, quantity: true, deletedAt: true },
    });
    expect(storedItem.name).toBe('Стаканы');
    expect(storedItem.quantity.toFixed(3)).toBe('3.000');
    expect(storedItem.deletedAt).toBeNull();

    // Оформлять заказы может только назначенный закупщик.
    const organizerOrders = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/orders`,
      organizerToken,
    ).send({ version: approvedRequest.version, revisionNo: reviewed.revisionNo });
    expect(organizerOrders.status).toBe(403);
    expect(errorCode(organizerOrders)).toBe('FORBIDDEN');
    const foreignOrders = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/orders`,
      otherPurchaserToken,
    ).send({ version: approvedRequest.version, revisionNo: reviewed.revisionNo });
    expect(foreignOrders.status).toBe(404);
    expect(errorCode(foreignOrders)).toBe('NOT_FOUND');

    const createOrders = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/orders`,
      purchaserToken,
    ).send({ version: approvedRequest.version, revisionNo: reviewed.revisionNo });
    expect(createOrders.status).toBe(201);
    const createdData = dataOf<{ orders: OrderBody[]; requestVersion: number }>(createOrders);
    expect(createdData.orders).toHaveLength(2);
    expect(createdData.requestVersion).toBe(approvedRequest.version + 1);
    const orderA = createdData.orders.find((order) => order.supplierId === supplierA.supplierId);
    const orderB = createdData.orders.find((order) => order.supplierId === supplierB.supplierId);
    expect(orderA).toMatchObject({
      revisionId: reviewed.revision.id,
      requestId: reviewed.requestId,
      pickup: 'Москва, склад 1',
      destination: 'Москва, зал Конгресс',
      delivery: '100.00',
      total: '476.50',
      status: 'AWAITING_PAYMENT',
      paidAt: null,
    });
    expect(orderA?.lines).toHaveLength(1);
    expect(orderA?.lines[0]).toMatchObject({
      name: 'Стаканы',
      unitCode: 'шт',
      quantity: '3.000',
      price: '125.50',
      subtotal: '376.50',
    });
    expect(orderB).toMatchObject({
      pickup: 'Москва, склад 2',
      destination: 'Москва, зал Конгресс',
      delivery: '50.00',
      total: '550.00',
      status: 'AWAITING_PAYMENT',
    });
    expect(orderB?.lines).toHaveLength(1);
    expect(orderB?.lines[0]).toMatchObject({
      name: 'Салфетки',
      quantity: '2.000',
      price: '250.00',
      subtotal: '500.00',
    });

    const storedRequest = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: reviewed.requestId },
      select: { status: true, version: true, committed: true },
    });
    expect(storedRequest.status).toBe('ORDERED');
    expect(storedRequest.version).toBe(approvedRequest.version + 1);
    expect(storedRequest.committed.toFixed(2)).toBe('1026.50');
    expect(await prisma.purchaseOrder.count({ where: { revisionId: reviewed.revision.id } })).toBe(
      2,
    );
    expect(await prisma.orderLine.count()).toBe(2);
    const snapshotAfterOrders = JSON.stringify(
      (
        await prisma.revision.findUniqueOrThrow({
          where: { id: reviewed.revision.id },
          select: { snapshot: true },
        })
      ).snapshot,
    );
    expect(snapshotAfterOrders).toBe(snapshotBeforeOrders);

    // Повторный вызов не создаёт дублей и возвращает 200 с теми же заказами.
    const repeated = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/orders`,
      purchaserToken,
    ).send({ version: approvedRequest.version, revisionNo: reviewed.revisionNo });
    expect(repeated.status).toBe(200);
    const repeatedData = dataOf<{ orders: OrderBody[]; requestVersion: number }>(repeated);
    expect(repeatedData.orders.map((order) => order.id).sort()).toEqual(
      createdData.orders.map((order) => order.id).sort(),
    );
    expect(repeatedData.requestVersion).toBe(approvedRequest.version + 1);
    expect(await prisma.purchaseOrder.count({ where: { revisionId: reviewed.revision.id } })).toBe(
      2,
    );
    expect(await prisma.orderLine.count()).toBe(2);

    // После оформления заказов возврат на доработку запрещён.
    const reopenAfterOrders = await authed(
      'post',
      `/api/requests/${reviewed.requestId}/reopen`,
      organizerToken,
    ).send({ version: approvedRequest.version + 1, reason: 'Поздно возвращать' });
    expect(reopenAfterOrders.status).toBe(409);
    expect(errorCode(reopenAfterOrders)).toBe('INVALID_STATE');

    // Список заказов доступен участникам в своей области видимости.
    const organizerList = await authed(
      'get',
      `/api/orders?requestId=${reviewed.requestId}`,
      organizerToken,
    );
    expect(organizerList.status).toBe(200);
    expect(dataOf<OrderBody[]>(organizerList)).toHaveLength(2);
    const purchaserList = await authed(
      'get',
      `/api/orders?requestId=${reviewed.requestId}`,
      purchaserToken,
    );
    expect(purchaserList.status).toBe(200);
    expect(dataOf<OrderBody[]>(purchaserList)).toHaveLength(2);
    const supplierList = await authed('get', '/api/orders', supplierAToken);
    expect(supplierList.status).toBe(200);
    const supplierOrders = dataOf<OrderBody[]>(supplierList);
    expect(supplierOrders).toHaveLength(1);
    expect(supplierOrders[0]?.supplierId).toBe(supplierA.supplierId);
  });
});
