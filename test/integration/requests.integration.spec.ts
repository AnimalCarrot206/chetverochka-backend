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

function errorBody(response: request.Response): {
  code: string;
  details?: { fields?: { row?: number; column?: string; reason?: string }[] };
} {
  return (response.body as { error: { code: string; details?: never } }).error;
}

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters
function dataOf<T>(response: request.Response): T {
  return (response.body as { data: T }).data;
}

describe('Requests, items, CSV import and claim', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitPieceId: string;
  let categoryDishesId: string;
  let productSugarId: string;

  async function createUser(email: string, role: Role): Promise<{ id: string; email: string }> {
    const created = await prisma.user.create({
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
    return created;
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

  async function createEvent(token: string): Promise<string> {
    const startAt = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const endAt = new Date(Date.now() + 40 * 86_400_000).toISOString();
    const response = await authed('post', '/api/events', token).send({
      name: 'Мероприятие для заявок',
      type: 'Конференция',
      location: 'Москва',
      startAt,
      endAt,
      budget: '100000.00',
    });
    expect(response.status).toBe(201);
    return dataOf<{ id: string }>(response).id;
  }

  function deadlineIso(): string {
    return new Date(Date.now() + 20 * 86_400_000).toISOString();
  }

  async function createDraft(
    token: string,
    eventId: string,
    title = 'Закупка посуды',
  ): Promise<{ id: string; version: number }> {
    const response = await authed('post', '/api/requests', token).send({
      eventId,
      title,
      deadline: deadlineIso(),
      budgetLimit: '50000.00',
      note: 'Примечание',
    });
    expect(response.status).toBe(201);
    return dataOf<{ id: string; version: number }>(response);
  }

  async function addManualItem(
    token: string,
    requestId: string,
    version: number,
    overrides: Record<string, unknown> = {},
  ): Promise<request.Response> {
    return authed('post', `/api/requests/${requestId}/items`, token).send({
      version,
      name: 'Стаканы',
      categoryId: categoryDishesId,
      unitId: unitPieceId,
      quantity: '50',
      details: 'Бумажные',
      ...overrides,
    });
  }

  async function submitRequest(
    token: string,
    requestId: string,
    version: number,
  ): Promise<request.Response> {
    return authed('post', `/api/requests/${requestId}/submit`, token).send({ version });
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
    const dishes = await prisma.category.create({ data: { name: 'Посуда' } });
    const food = await prisma.category.create({ data: { name: 'Продукты' } });
    unitPieceId = piece.id;
    categoryDishesId = dishes.id;
    const sugar = await prisma.product.create({
      data: {
        name: 'Сахар',
        categoryId: food.id,
        unitId: kg.id,
        details: 'Белый',
      },
    });
    productSugarId = sugar.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('covers T04 access isolation, T06 item validation and duplicates, and the request lifecycle', async () => {
    const organizer = await createUser('organizer@request.test', 'ORGANIZER');
    await createUser('other@request.test', 'ORGANIZER');
    const purchaser = await createUser('purchaser@request.test', 'PURCHASER');
    const otherPurchaser = await createUser('purchaser2@request.test', 'PURCHASER');
    const token = await login(organizer.email);
    const otherToken = await login('other@request.test');
    const purchaserToken = await login(purchaser.email);
    const otherPurchaserToken = await login(otherPurchaser.email);

    const eventId = await createEvent(token);
    const draft = await createDraft(token, eventId);

    const card = await authed('get', `/api/requests/${draft.id}`, token);
    expect(card.status).toBe(200);
    const cardData = dataOf<{ number: string; status: string; version: number; items: unknown[] }>(
      card,
    );
    expect(cardData.number).toMatch(/^REQ-\d{6}$/);
    expect(cardData.status).toBe('DRAFT');
    expect(cardData.items).toEqual([]);

    // T04: чужая заявка недоступна и не раскрывает существование
    expect((await authed('get', `/api/requests/${draft.id}`, otherToken)).status).toBe(404);
    expect(
      (
        await authed('patch', `/api/requests/${draft.id}`, otherToken).send({
          version: 1,
          title: 'Чужая',
        })
      ).status,
    ).toBe(404);
    expect((await authed('get', `/api/requests/${draft.id}`, purchaserToken)).status).toBe(404);
    expect((await authed('get', `/api/requests/${draft.id}/comments`, otherToken)).status).toBe(
      404,
    );
    const otherList = await authed('get', '/api/requests', otherToken);
    expect(otherList.status).toBe(200);
    expect((otherList.body as { meta: { total: number } }).meta.total).toBe(0);
    expect((await authed('get', '/api/requests/free', token)).status).toBe(403);

    // T06: ноль и дробное количество для штучной единицы не сохраняются
    const zero = await addManualItem(token, draft.id, 1, { quantity: '0' });
    expect(zero.status).toBe(400);
    expect(errorBody(zero).code).toBe('INVALID_QUANTITY');
    const fractionalPiece = await addManualItem(token, draft.id, 1, { quantity: '1.5' });
    expect(fractionalPiece.status).toBe(400);
    expect(errorBody(fractionalPiece).code).toBe('INVALID_QUANTITY');
    const afterInvalid = dataOf<{ items: unknown[]; version: number }>(
      await authed('get', `/api/requests/${draft.id}`, token),
    );
    expect(afterInvalid.items).toHaveLength(0);
    expect(afterInvalid.version).toBe(1);

    const added = await addManualItem(token, draft.id, 1);
    expect(added.status).toBe(201);
    const afterAdd = dataOf<{ items: { quantity: string }[]; version: number }>(added);
    expect(afterAdd.items).toHaveLength(1);
    expect(afterAdd.items[0]?.quantity).toBe('50.000');
    expect(afterAdd.version).toBe(2);

    // Дубль требует подтверждения allowDuplicate=true
    const duplicate = await addManualItem(token, draft.id, 2, {
      name: '  СТАКАНЫ ',
      details: ' бумажные ',
      quantity: '10',
    });
    expect(duplicate.status).toBe(409);
    expect(errorBody(duplicate).code).toBe('DUPLICATE_ITEM');
    const duplicateDetails = (duplicate.body as { error: { details: { matches: unknown[] } } })
      .error.details;
    expect(duplicateDetails.matches).toHaveLength(1);

    const allowedDuplicate = await addManualItem(token, draft.id, 2, {
      name: ' стаканы ',
      details: 'Бумажные',
      quantity: '10',
      allowDuplicate: true,
    });
    expect(allowedDuplicate.status).toBe(201);
    expect(dataOf<{ items: unknown[]; version: number }>(allowedDuplicate).items).toHaveLength(2);
    expect(dataOf<{ version: number }>(allowedDuplicate).version).toBe(3);

    // Каталожная позиция с дробным количеством кг
    const productItem = await authed('post', `/api/requests/${draft.id}/items`, token).send({
      version: 3,
      productId: productSugarId,
      quantity: '0.125',
    });
    expect(productItem.status).toBe(201);
    const afterProduct = dataOf<{
      items: { productId: string | null; quantity: string }[];
      version: number;
    }>(productItem);
    expect(afterProduct.items).toHaveLength(3);
    expect(afterProduct.items.some((item) => item.productId === productSugarId)).toBe(true);
    expect(afterProduct.items.some((item) => item.quantity === '0.125')).toBe(true);
    expect(afterProduct.version).toBe(4);

    const submitted = await submitRequest(token, draft.id, 4);
    expect(submitted.status).toBe(200);
    const submittedData = dataOf<{ status: string; version: number }>(submitted);
    expect(submittedData.status).toBe('NEW');
    expect(submittedData.version).toBe(5);

    const free = await authed(
      'get',
      `/api/requests/free?q=${encodeURIComponent('посуды')}`,
      purchaserToken,
    );
    expect(free.status).toBe(200);
    const freeData =
      dataOf<{ id: string; itemCount: number; version: number; number: string }[]>(free);
    expect(freeData).toHaveLength(1);
    expect(freeData[0]?.id).toBe(draft.id);
    expect(freeData[0]?.itemCount).toBe(3);
    expect(freeData[0]?.version).toBe(5);

    const claimed = await authed('post', `/api/requests/${draft.id}/claim`, purchaserToken).send({
      version: 5,
    });
    expect(claimed.status).toBe(200);
    const claimedData = dataOf<{ status: string; purchaserId: string; version: number }>(claimed);
    expect(claimedData.status).toBe('COLLECTING');
    expect(claimedData.purchaserId).toBe(purchaser.id);
    expect(claimedData.version).toBe(6);

    const claimedAgain = await authed(
      'post',
      `/api/requests/${draft.id}/claim`,
      otherPurchaserToken,
    ).send({ version: 6 });
    expect(claimedAgain.status).toBe(409);
    expect(errorBody(claimedAgain).code).toBe('ALREADY_CLAIMED');
    expect((await authed('get', `/api/requests/${draft.id}`, otherPurchaserToken)).status).toBe(
      404,
    );
    expect((await authed('get', `/api/requests/${draft.id}`, purchaserToken)).status).toBe(200);

    const freeAfter = await authed('get', '/api/requests/free', otherPurchaserToken);
    expect(dataOf<unknown[]>(freeAfter)).toHaveLength(0);

    const purchaserList = await authed('get', '/api/requests', purchaserToken);
    expect((purchaserList.body as { meta: { total: number } }).meta.total).toBe(1);

    const comment = await authed('post', `/api/requests/${draft.id}/comments`, purchaserToken).send(
      {
        text: 'Уточните цвет',
      },
    );
    expect(comment.status).toBe(201);
    expect(dataOf<{ authorId: string; text: string }>(comment)).toMatchObject({
      authorId: purchaser.id,
      text: 'Уточните цвет',
    });
    const comments = await authed('get', `/api/requests/${draft.id}/comments`, token);
    expect(comments.status).toBe(200);
    expect(dataOf<unknown[]>(comments)).toHaveLength(1);
    expect((comments.body as { meta: { total: number } }).meta.total).toBe(1);

    const history = await authed('get', `/api/requests/${draft.id}/history`, token);
    expect(history.status).toBe(200);
    const historyRows = dataOf<{ action: string }[]>(history);
    const actions = historyRows.map((entry) => entry.action);
    expect(actions).toContain('create');
    expect(actions).toContain('item.added');
    expect(actions).toContain('submit');
    expect(actions).toContain('claim');
    expect(actions).toContain('comment.added');

    expect(
      (
        await authed('post', `/api/requests/${draft.id}/cancel`, purchaserToken).send({
          version: 6,
          reason: 'Недоступно',
        })
      ).status,
    ).toBe(403);

    const cancelled = await authed('post', `/api/requests/${draft.id}/cancel`, token).send({
      version: 6,
      reason: 'Отмена закупки',
    });
    expect(cancelled.status).toBe(200);
    expect(dataOf<{ status: string; committed: string }>(cancelled)).toMatchObject({
      status: 'CANCELLED',
      committed: '0.00',
    });
    const cancelledVersion = dataOf<{ version: number }>(cancelled).version;
    const archived = await authed('post', `/api/requests/${draft.id}/archive`, token).send({
      version: cancelledVersion,
    });
    expect(archived.status).toBe(200);
    expect(dataOf<{ status: string }>(archived).status).toBe('ARCHIVED');

    const archivedComment = await authed('post', `/api/requests/${draft.id}/comments`, token).send({
      text: 'После архива',
    });
    expect(archivedComment.status).toBe(409);
    expect(errorBody(archivedComment).code).toBe('INVALID_STATE');

    const emptyDraft = await createDraft(token, eventId, 'Пустой черновик');
    const removed = await authed(
      'delete',
      `/api/requests/${emptyDraft.id}?version=${emptyDraft.version}`,
      token,
    );
    expect(removed.status).toBe(204);
    expect((await authed('get', `/api/requests/${emptyDraft.id}`, token)).status).toBe(404);
  });

  it('T05: two purchasers claiming a NEW request concurrently — one succeeds, one gets 409 ALREADY_CLAIMED', async () => {
    const organizer = await createUser('org-t05@request.test', 'ORGANIZER');
    const purchaser1 = await createUser('p1-t05@request.test', 'PURCHASER');
    const purchaser2 = await createUser('p2-t05@request.test', 'PURCHASER');
    const token = await login(organizer.email);
    const token1 = await login(purchaser1.email);
    const token2 = await login(purchaser2.email);
    const eventId = await createEvent(token);
    const draft = await createDraft(token, eventId, 'Конкурентная заявка');
    expect((await addManualItem(token, draft.id, 1)).status).toBe(201);
    expect((await submitRequest(token, draft.id, 2)).status).toBe(200);

    const [first, second] = await Promise.all([
      authed('post', `/api/requests/${draft.id}/claim`, token1).send({ version: 3 }),
      authed('post', `/api/requests/${draft.id}/claim`, token2).send({ version: 3 }),
    ]);
    const statuses = [first.status, second.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    const conflict = first.status === 409 ? first : second;
    expect(errorBody(conflict).code).toBe('ALREADY_CLAIMED');
    const winnerId = first.status === 200 ? purchaser1.id : purchaser2.id;
    const row = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: draft.id },
      select: { status: true, purchaserId: true, version: true },
    });
    expect(row.status).toBe('COLLECTING');
    expect(row.purchaserId).toBe(winnerId);
    expect(row.version).toBe(4);
  });

  it('T07: CSV import with one bad row rolls back entirely and reports row and column', async () => {
    const organizer = await createUser('org-t07@request.test', 'ORGANIZER');
    const token = await login(organizer.email);
    const eventId = await createEvent(token);
    const draft = await createDraft(token, eventId, 'Импорт CSV');

    const badCsv = [
      'name;category;unitCode;quantity;details',
      'Стаканы;Посуда;шт;50;Бумажные',
      'Салфетки;Посуда;шт;abc;Белые',
    ].join('\n');
    const badImport = await authed('post', `/api/requests/${draft.id}/import`, token)
      .field('version', '1')
      .attach('file', Buffer.from(badCsv, 'utf8'), 'items.csv');
    expect(badImport.status).toBe(400);
    const badError = errorBody(badImport);
    expect(badError.code).toBe('INVALID_CSV');
    expect(badError.details?.fields?.[0]).toMatchObject({ row: 3, column: 'quantity' });
    expect(await prisma.item.count({ where: { requestId: draft.id } })).toBe(0);
    const versionAfterBad = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: draft.id },
      select: { version: true },
    });
    expect(versionAfterBad.version).toBe(1);

    const goodCsv = `\uFEFF${[
      'name;category;unitCode;quantity;details',
      'Стаканы;посуда;шт;50;Бумажные',
      'Сахар;Продукты;кг;1,5;Белый',
    ].join('\r\n')}\r\n`;
    const goodImport = await authed('post', `/api/requests/${draft.id}/import`, token)
      .field('version', '1')
      .attach('file', Buffer.from(goodCsv, 'utf8'), 'items.csv');
    expect(goodImport.status).toBe(200);
    const imported = dataOf<{
      version: number;
      items: { name: string; quantity: string }[];
    }>(goodImport);
    expect(imported.version).toBe(2);
    expect(imported.items).toHaveLength(2);
    expect(imported.items.map((item) => item.quantity).sort()).toEqual(['1.500', '50.000']);

    const rollbackCsv = [
      'name;category;unitCode;quantity;details',
      'Ложки;Посуда;шт;10;',
      'Салфетки;Несуществующая категория;шт;10;Белые',
    ].join('\n');
    const rollbackImport = await authed('post', `/api/requests/${draft.id}/import`, token)
      .field('version', '2')
      .attach('file', Buffer.from(rollbackCsv, 'utf8'), 'items.csv');
    expect(rollbackImport.status).toBe(400);
    expect(errorBody(rollbackImport).code).toBe('INVALID_CSV');
    expect(await prisma.item.count({ where: { requestId: draft.id } })).toBe(2);
    const versionAfterRollback = await prisma.purchaseRequest.findUniqueOrThrow({
      where: { id: draft.id },
      select: { version: true },
    });
    expect(versionAfterRollback.version).toBe(2);
  });
});
