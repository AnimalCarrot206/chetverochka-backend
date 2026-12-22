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

interface InvitationBody {
  id: string;
  requestId: string;
  supplierId: string;
  round: number;
  status: string;
  version: number;
  delivery: string;
  terms: string | null;
  expiresAt: string;
  supplyAt: string | null;
  items: { id: string; name: string; quantity: string }[];
  offers: { id: string; itemId: string; price: string }[];
}

describe('Invitations and supplier offers', () => {
  let app: NestExpressApplication;
  let prisma: PrismaClient;
  let passwordHash: string;
  let unitPieceId: string;
  let categoryDishesId: string;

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
  ): Promise<{ userId: string; supplierId: string; email: string }> {
    const user = await createUser(email, 'SUPPLIER');
    const supplier = await prisma.supplier.create({
      data: {
        userId: user.id,
        name,
        pickupAddress: 'Москва, склад 1',
      },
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

  async function setupRequest(): Promise<{
    requestId: string;
    organizerToken: string;
    purchaserToken: string;
    otherPurchaserToken: string;
  }> {
    const organizer = await createUser('organizer@offers.test', 'ORGANIZER');
    await createUser('other-org@offers.test', 'ORGANIZER');
    const purchaser = await createUser('purchaser@offers.test', 'PURCHASER');
    const otherPurchaser = await createUser('purchaser2@offers.test', 'PURCHASER');
    const organizerToken = await login(organizer.email);
    const purchaserToken = await login(purchaser.email);
    const otherPurchaserToken = await login(otherPurchaser.email);

    const startAt = new Date(Date.now() + 10 * 86_400_000).toISOString();
    const endAt = new Date(Date.now() + 40 * 86_400_000).toISOString();
    const event = await authed('post', '/api/events', organizerToken).send({
      name: 'Мероприятие для приглашений',
      type: 'Конференция',
      location: 'Москва',
      startAt,
      endAt,
      budget: '100000.00',
    });
    expect(event.status).toBe(201);
    const eventId = dataOf<{ id: string }>(event).id;

    const draft = await authed('post', '/api/requests', organizerToken).send({
      eventId,
      title: 'Закупка посуды',
      deadline: deadlineIso(),
      budgetLimit: '50000.00',
    });
    expect(draft.status).toBe(201);
    const requestId = dataOf<{ id: string }>(draft).id;

    const added = await authed('post', `/api/requests/${requestId}/items`, organizerToken).send({
      version: 1,
      name: 'Стаканы',
      categoryId: categoryDishesId,
      unitId: unitPieceId,
      quantity: '50',
      details: 'Бумажные',
    });
    expect(added.status).toBe(201);
    const secondItem = await authed(
      'post',
      `/api/requests/${requestId}/items`,
      organizerToken,
    ).send({
      version: 2,
      name: 'Салфетки',
      categoryId: categoryDishesId,
      unitId: unitPieceId,
      quantity: '100',
    });
    expect(secondItem.status).toBe(201);
    expect(
      (
        await authed('post', `/api/requests/${requestId}/submit`, organizerToken).send({
          version: 3,
        })
      ).status,
    ).toBe(200);
    const claim = await authed('post', `/api/requests/${requestId}/claim`, purchaserToken).send({
      version: 4,
    });
    expect(claim.status).toBe(200);
    expect(dataOf<{ status: string }>(claim).status).toBe('COLLECTING');

    return { requestId, organizerToken, purchaserToken, otherPurchaserToken };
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
    const dishes = await prisma.category.create({ data: { name: 'Посуда' } });
    unitPieceId = piece.id;
    categoryDishesId = dishes.id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await app.close();
  });

  it('T08: supplier sees only own invitations without competitors prices or budget, cannot access others', async () => {
    const { requestId, purchaserToken, otherPurchaserToken, organizerToken } = await setupRequest();
    const supplierA = await createSupplier('supplier-a@offers.test', 'Поставщик А');
    const supplierB = await createSupplier('supplier-b@offers.test', 'Поставщик Б');
    const supplierAToken = await login(supplierA.email);
    const supplierBToken = await login(supplierB.email);

    const expiresAt = expiresIso();
    const created = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      purchaserToken,
    ).send({
      version: 5,
      supplierIds: [supplierA.supplierId, supplierB.supplierId],
      expiresAt,
    });
    expect(created.status).toBe(201);
    const createdData = dataOf<{ requestVersion: number; invitations: InvitationBody[] }>(created);
    expect(createdData.requestVersion).toBe(6);
    expect(createdData.invitations).toHaveLength(2);
    const inviteA = createdData.invitations.find(
      (item) => item.supplierId === supplierA.supplierId,
    );
    const inviteB = createdData.invitations.find(
      (item) => item.supplierId === supplierB.supplierId,
    );
    const invitationA = inviteA;
    const invitationB = inviteB;
    if (invitationA === undefined || invitationB === undefined) {
      throw new Error('Invitations were not created');
    }
    expect(invitationA.items).toHaveLength(2);
    expect(invitationA.status).toBe('SENT');

    // Повторное приглашение того же поставщика в текущем раунде запрещено
    const duplicate = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      purchaserToken,
    ).send({ version: 6, supplierIds: [supplierA.supplierId], expiresAt });
    expect(duplicate.status).toBe(409);
    expect(errorCode(duplicate)).toBe('INVALID_STATE');

    // Срок позже deadline и неактивный поставщик отклоняются
    const beyondDeadline = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      purchaserToken,
    ).send({
      version: 6,
      supplierIds: [supplierA.supplierId],
      expiresAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    });
    expect(beyondDeadline.status).toBe(400);
    expect(errorCode(beyondDeadline)).toBe('VALIDATION_ERROR');

    // Поставщик Б отвечает по части позиций
    const firstItemId = invitationB.items[0]?.id ?? '';
    const answer = await authed(
      'post',
      `/api/invitations/${invitationB.id}/respond`,
      supplierBToken,
    ).send({
      version: 1,
      lines: [{ itemId: firstItemId, price: '150.00' }],
      delivery: '100.00',
      supplyAt: supplyIso(),
      terms: 'Самовывоз',
    });
    expect(answer.status).toBe(200);
    const answered = dataOf<InvitationBody>(answer);
    expect(answered.status).toBe('ANSWERED');
    expect(answered.version).toBe(2);
    expect(answered.delivery).toBe('100.00');
    expect(answered.offers).toHaveLength(1);
    expect(answered.offers[0]?.price).toBe('150.00');

    // Один окончательный ответ: повтор отклоняется
    const secondAnswer = await authed(
      'post',
      `/api/invitations/${invitationB.id}/respond`,
      supplierBToken,
    ).send({
      version: 2,
      lines: [{ itemId: firstItemId, price: '140.00' }],
      delivery: '0.00',
      supplyAt: supplyIso(),
    });
    expect(secondAnswer.status).toBe(409);
    expect(errorCode(secondAnswer)).toBe('INVALID_STATE');
    const declineAnswered = await authed(
      'post',
      `/api/invitations/${invitationB.id}/decline`,
      supplierBToken,
    ).send({ version: 2 });
    expect(declineAnswered.status).toBe(409);

    // Своё приглашение поставщика А: нет бюджета и цен конкурента
    const own = await authed('get', `/api/invitations/${invitationA.id}`, supplierAToken);
    expect(own.status).toBe(200);
    const ownRaw = JSON.stringify(own.body);
    expect(ownRaw).not.toContain('budgetLimit');
    expect(ownRaw).not.toContain('50000.00');
    expect(ownRaw).not.toContain(supplierB.supplierId);
    expect(ownRaw).not.toContain('150.00');
    const ownData = dataOf<InvitationBody>(own);
    expect(ownData.id).toBe(invitationA.id);
    expect(ownData.items).toHaveLength(2);
    expect(ownData.offers).toEqual([]);

    const ownList = await authed('get', '/api/invitations', supplierAToken);
    expect(ownList.status).toBe(200);
    const listItems = dataOf<InvitationBody[]>(ownList);
    expect(listItems).toHaveLength(1);
    expect(listItems[0]?.id).toBe(invitationA.id);
    expect(JSON.stringify(ownList.body)).not.toContain('150.00');
    expect(JSON.stringify(ownList.body)).not.toContain('budgetLimit');

    // T08: чужое приглашение и чужой ответ недоступны
    expect((await authed('get', `/api/invitations/${invitationB.id}`, supplierAToken)).status).toBe(
      404,
    );
    expect(
      (
        await authed('post', `/api/invitations/${invitationB.id}/respond`, supplierAToken).send({
          version: 1,
          lines: [{ itemId: firstItemId, price: '1.00' }],
          delivery: '0.00',
          supplyAt: supplyIso(),
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await authed('post', `/api/invitations/${invitationB.id}/decline`, supplierAToken).send({
          version: 1,
        })
      ).status,
    ).toBe(404);
    expect((await authed('get', `/api/invitations/${invitationA.id}`, supplierBToken)).status).toBe(
      404,
    );

    // Поставщик не видит приглашения заявки и чужие заявки
    expect(
      (await authed('get', `/api/requests/${requestId}/invitations`, supplierAToken)).status,
    ).toBe(403);
    expect(
      (await authed('get', `/api/requests/${requestId}/invitations`, otherPurchaserToken)).status,
    ).toBe(404);

    // Закупщик видит все приглашения раунда и ответы
    const purchaserList = await authed(
      'get',
      `/api/requests/${requestId}/invitations?round=1`,
      purchaserToken,
    );
    expect(purchaserList.status).toBe(200);
    const purchaserInvites = dataOf<InvitationBody[]>(purchaserList);
    expect(purchaserInvites).toHaveLength(2);
    const answeredView = purchaserInvites.find((item) => item.id === invitationB.id);
    expect(answeredView?.status).toBe('ANSWERED');
    expect(answeredView?.offers[0]?.price).toBe('150.00');
    expect((purchaserList.body as { meta: { total: number } }).meta.total).toBe(2);

    // Валидация цен и срока готовности
    const zeroPrice = await authed(
      'post',
      `/api/invitations/${invitationA.id}/respond`,
      supplierAToken,
    ).send({
      version: 1,
      lines: [{ itemId: firstItemId, price: '0' }],
      delivery: '0.00',
      supplyAt: supplyIso(),
    });
    expect(zeroPrice.status).toBe(400);
    expect(errorCode(zeroPrice)).toBe('VALIDATION_ERROR');
    const lateSupply = await authed(
      'post',
      `/api/invitations/${invitationA.id}/respond`,
      supplierAToken,
    ).send({
      version: 1,
      lines: [{ itemId: firstItemId, price: '10.00' }],
      delivery: '0.00',
      supplyAt: new Date(Date.now() + 25 * 86_400_000).toISOString(),
    });
    expect(lateSupply.status).toBe(400);
    expect(errorCode(lateSupply)).toBe('VALIDATION_ERROR');

    // Отказ сохраняет статус DECLINED
    const declined = await authed(
      'post',
      `/api/invitations/${invitationA.id}/decline`,
      supplierAToken,
    ).send({ version: 1, reason: 'Нет свободных мощностей' });
    expect(declined.status).toBe(200);
    expect(dataOf<InvitationBody>(declined).status).toBe('DECLINED');

    // История заявки содержит действия по приглашениям
    const history = await authed('get', `/api/requests/${requestId}/history`, organizerToken);
    const actions = dataOf<{ action: string }[]>(history).map((entry) => entry.action);
    expect(actions).toContain('invitations.sent');
    expect(actions).toContain('invitation.answered');
    expect(actions).toContain('invitation.declined');
  });

  it('returns 422 INVITE_EXPIRED for expired invitations and closes them', async () => {
    const { requestId, purchaserToken } = await setupRequest();
    const supplier = await createSupplier('supplier-exp@offers.test', 'Поставщик Срок');
    const supplierToken = await login(supplier.email);

    const created = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      purchaserToken,
    ).send({
      version: 5,
      supplierIds: [supplier.supplierId],
      expiresAt: expiresIso(),
    });
    expect(created.status).toBe(201);
    const invitation = dataOf<{ invitations: InvitationBody[] }>(created).invitations[0];
    if (invitation === undefined) {
      throw new Error('Invitation was not created');
    }
    const invite = invitation;

    // Серверное время истекло: имитируем истёкший expiresAt в БД
    await prisma.invitation.update({
      where: { id: invite.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const expiredResponse = await authed(
      'post',
      `/api/invitations/${invite.id}/respond`,
      supplierToken,
    ).send({
      version: 1,
      lines: [{ itemId: invite.items[0]?.id ?? '', price: '10.00' }],
      delivery: '0.00',
      supplyAt: supplyIso(),
    });
    expect(expiredResponse.status).toBe(422);
    expect(errorCode(expiredResponse)).toBe('INVITE_EXPIRED');
    const stored = await prisma.invitation.findUniqueOrThrow({
      where: { id: invite.id },
      select: { status: true, version: true },
    });
    expect(stored.status).toBe('EXPIRED');
    expect(await prisma.offer.count({ where: { invitationId: invite.id } })).toBe(0);

    const own = await authed('get', `/api/invitations/${invite.id}`, supplierToken);
    expect(own.status).toBe(200);
    expect(dataOf<InvitationBody>(own).status).toBe('EXPIRED');

    const declineExpired = await authed(
      'post',
      `/api/invitations/${invite.id}/decline`,
      supplierToken,
    ).send({ version: 2 });
    expect(declineExpired.status).toBe(422);
    expect(errorCode(declineExpired)).toBe('INVITE_EXPIRED');
  });

  it('returns request from REWORK to COLLECTING on a new round mailing', async () => {
    const { requestId, purchaserToken } = await setupRequest();
    const supplier = await createSupplier('supplier-round@offers.test', 'Поставщик Раунд');
    const supplierToken = await login(supplier.email);

    const nextRound = await authed(
      'post',
      `/api/requests/${requestId}/next-round`,
      purchaserToken,
    ).send({ version: 5, reason: 'Новые условия' });
    expect(nextRound.status).toBe(200);
    const rework = dataOf<{ status: string; round: number; version: number }>(nextRound);
    expect(rework.status).toBe('REWORK');
    expect(rework.round).toBe(2);

    const created = await authed(
      'post',
      `/api/requests/${requestId}/invitations`,
      purchaserToken,
    ).send({
      version: rework.version,
      supplierIds: [supplier.supplierId],
      expiresAt: expiresIso(),
    });
    expect(created.status).toBe(201);
    const result = dataOf<{ requestVersion: number; invitations: InvitationBody[] }>(created);
    expect(result.requestVersion).toBe(rework.version + 1);
    expect(result.invitations[0]?.round).toBe(2);

    const card = await authed('get', `/api/requests/${requestId}`, purchaserToken);
    expect(dataOf<{ status: string; round: number }>(card)).toMatchObject({
      status: 'COLLECTING',
      round: 2,
    });

    // Отказ на приглашении другого поставщика доступен только владельцу
    const list = await authed('get', '/api/invitations', supplierToken);
    expect(dataOf<InvitationBody[]>(list)).toHaveLength(1);
  });
});
