import { execSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestPrisma, truncateAll } from './helpers.js';

describe('database constraints', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    execSync('pnpm exec prisma migrate deploy', {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL },
      stdio: 'pipe',
    });
    prisma = createTestPrisma();
    await truncateAll(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('creates the partial unique index for open issues', async () => {
    const rows = await prisma.$queryRaw<{ indexdef: string }[]>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'Issue_parcelId_open_key'
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.indexdef).toContain('UNIQUE INDEX');
    expect(rows[0]?.indexdef).toContain('WHERE ("resolvedAt" IS NULL)');
  });

  it('creates all required CHECK constraints', async () => {
    const rows = await prisma.$queryRaw<{ conname: string }[]>`
      SELECT conname FROM pg_constraint WHERE contype = 'c'
    `;
    const names = new Set(rows.map((row) => row.conname));
    for (const required of [
      'Item_quantity_check',
      'OrderLine_quantity_check',
      'ParcelLine_quantity_check',
      'Event_budget_check',
      'Event_dates_check',
      'Document_size_check',
      'User_version_check',
      'Payment_amount_check',
    ]) {
      expect(names.has(required)).toBe(true);
    }
  });

  it('rejects invalid values with CHECK constraints', async () => {
    const userId = randomUUID();
    const eventId = randomUUID();
    const categoryId = randomUUID();
    const unitId = randomUUID();
    const requestId = randomUUID();

    await prisma.user.create({
      data: {
        id: userId,
        email: `owner-${userId}@example.test`,
        passwordHash: 'hash',
        fullName: 'Тестовый владелец',
        role: 'ORGANIZER',
        status: 'ACTIVE',
      },
    });
    await prisma.category.create({ data: { id: categoryId, name: `Категория ${categoryId}` } });
    await prisma.unit.create({
      data: { id: unitId, code: `u${unitId.slice(0, 8)}`, name: 'Штука', fractional: false },
    });

    await expect(
      prisma.event.create({
        data: {
          id: eventId,
          organizerId: userId,
          name: 'Некорректные даты',
          type: 'Тест',
          location: 'Зал',
          startAt: new Date('2026-12-10T12:00:00Z'),
          endAt: new Date('2026-12-10T11:00:00Z'),
          budget: '1000.00',
        },
      }),
    ).rejects.toThrow();

    await prisma.event.create({
      data: {
        id: eventId,
        organizerId: userId,
        name: 'Корректное мероприятие',
        type: 'Тест',
        location: 'Зал',
        startAt: new Date('2026-12-10T10:00:00Z'),
        endAt: new Date('2026-12-10T12:00:00Z'),
        budget: '1000.00',
      },
    });
    await prisma.purchaseRequest.create({
      data: {
        id: requestId,
        eventId,
        title: 'Заявка',
        deadline: new Date('2026-12-10T11:00:00Z'),
        budgetLimit: '500.00',
      },
    });

    await expect(
      prisma.item.create({
        data: {
          requestId,
          name: 'Нулевое количество',
          categoryId,
          unitId,
          quantity: '0.000',
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.item.create({
        data: {
          requestId,
          name: 'Отрицательное количество',
          categoryId,
          unitId,
          quantity: '-1.000',
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.document.create({
        data: {
          requestId,
          authorId: userId,
          kind: 'OTHER',
          name: 'empty.txt',
          mime: 'text/plain',
          size: 0,
          storageKey: randomUUID(),
        },
      }),
    ).rejects.toThrow();

    await expect(
      prisma.user.update({ where: { id: userId }, data: { version: 0 } }),
    ).rejects.toThrow();

    const validItem = await prisma.item.create({
      data: {
        requestId,
        name: 'Корректная позиция',
        categoryId,
        unitId,
        quantity: '2.500',
      },
    });
    expect(validItem.quantity.toString()).toBe('2.5');
  });

  it('allows only one open issue per parcel', async () => {
    const userId = randomUUID();
    const supplierUserId = randomUUID();
    const supplierId = randomUUID();
    const eventId = randomUUID();
    const requestId = randomUUID();
    const categoryId = randomUUID();
    const unitId = randomUUID();
    const itemId = randomUUID();
    const invitationId = randomUUID();
    const offerId = randomUUID();
    const revisionId = randomUUID();
    const orderId = randomUUID();
    const orderLineId = randomUUID();
    const parcelId = randomUUID();

    await prisma.user.createMany({
      data: [
        {
          id: userId,
          email: `owner-${userId}@example.test`,
          passwordHash: 'hash',
          fullName: 'Владелец',
          role: 'ORGANIZER',
          status: 'ACTIVE',
        },
        {
          id: supplierUserId,
          email: `supplier-${supplierUserId}@example.test`,
          passwordHash: 'hash',
          fullName: 'Поставщик',
          role: 'SUPPLIER',
          status: 'ACTIVE',
        },
      ],
    });
    await prisma.supplier.create({
      data: {
        id: supplierId,
        userId: supplierUserId,
        name: 'Поставщик',
        pickupAddress: 'Склад',
      },
    });
    await prisma.category.create({ data: { id: categoryId, name: `Категория ${categoryId}` } });
    await prisma.unit.create({
      data: { id: unitId, code: `u${unitId.slice(0, 8)}`, name: 'Штука' },
    });
    await prisma.event.create({
      data: {
        id: eventId,
        organizerId: userId,
        name: 'Мероприятие',
        type: 'Тест',
        location: 'Зал',
        startAt: new Date('2026-12-10T10:00:00Z'),
        endAt: new Date('2026-12-10T12:00:00Z'),
        budget: '1000.00',
      },
    });
    await prisma.purchaseRequest.create({
      data: {
        id: requestId,
        eventId,
        title: 'Заявка',
        deadline: new Date('2026-12-10T11:00:00Z'),
        budgetLimit: '500.00',
      },
    });
    await prisma.item.create({
      data: {
        id: itemId,
        requestId,
        name: 'Стаканы',
        categoryId,
        unitId,
        quantity: '5.000',
      },
    });
    await prisma.invitation.create({
      data: {
        id: invitationId,
        requestId,
        supplierId,
        round: 1,
        expiresAt: new Date('2026-12-09T10:00:00Z'),
      },
    });
    await prisma.offer.create({
      data: { id: offerId, invitationId, itemId, price: '10.00' },
    });
    await prisma.revision.create({
      data: {
        id: revisionId,
        requestId,
        number: 1,
        authorId: userId,
        snapshot: {},
        total: '50.00',
      },
    });
    await prisma.purchaseOrder.create({
      data: {
        id: orderId,
        revisionId,
        supplierId,
        pickup: 'Склад',
        destination: 'Зал',
        delivery: '0.00',
        total: '50.00',
      },
    });
    await prisma.orderLine.create({
      data: {
        id: orderLineId,
        orderId,
        offerId,
        name: 'Стаканы',
        unitCode: 'шт',
        quantity: '5.000',
        price: '10.00',
        subtotal: '50.00',
      },
    });
    await prisma.parcel.create({
      data: { id: parcelId, orderId, number: 1 },
    });

    const firstIssue = await prisma.issue.create({
      data: {
        parcelId,
        actorId: userId,
        kind: 'DAMAGED',
        comment: 'Повреждена упаковка',
      },
    });
    await expect(
      prisma.issue.create({
        data: {
          parcelId,
          actorId: userId,
          kind: 'SHORTAGE',
          comment: 'Не хватает позиции',
        },
      }),
    ).rejects.toThrow();

    await prisma.issue.update({
      where: { id: firstIssue.id },
      data: { resolvedAt: new Date(), resolution: 'Урегулировано' },
    });
    const secondIssue = await prisma.issue.create({
      data: {
        parcelId,
        actorId: userId,
        kind: 'SHORTAGE',
        comment: 'Повторное замечание',
      },
    });
    expect(secondIssue.id).toBeTruthy();
  });
});
