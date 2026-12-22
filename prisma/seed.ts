import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';
import type { Prisma } from '../src/generated/prisma/client.js';

const SEED_MARKER_ID = '00000000-0000-4000-8000-000000000002';
const SEED_MARKER_ACTION = 'SEED_V1';

const USERS = [
  {
    id: '10000000-0000-4000-8000-000000000001',
    email: 'admin@chetverochka.test',
    fullName: 'Администратор стенда',
    role: 'ADMIN',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000002',
    email: 'organizer@chetverochka.test',
    fullName: 'Анна Организатор',
    role: 'ORGANIZER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000003',
    email: 'other@chetverochka.test',
    fullName: 'Олег Другой организатор',
    role: 'ORGANIZER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000004',
    email: 'buyer@chetverochka.test',
    fullName: 'Борис Закупщик',
    role: 'PURCHASER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000005',
    email: 'buyer2@chetverochka.test',
    fullName: 'Вера Второй закупщик',
    role: 'PURCHASER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000006',
    email: 'supplier1@chetverochka.test',
    fullName: 'Пётр Поставщик посуды',
    role: 'SUPPLIER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000007',
    email: 'supplier2@chetverochka.test',
    fullName: 'Мария Поставщик декора',
    role: 'SUPPLIER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000008',
    email: 'courier@chetverochka.test',
    fullName: 'Кирилл Курьер',
    role: 'COURIER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000009',
    email: 'courier2@chetverochka.test',
    fullName: 'Ксения Второй курьер',
    role: 'COURIER',
    status: 'ACTIVE',
  },
  {
    id: '10000000-0000-4000-8000-000000000010',
    email: 'pending@chetverochka.test',
    fullName: 'Павел Ожидающий',
    role: 'COURIER',
    status: 'PENDING',
  },
] as const;

const USER = {
  admin: '10000000-0000-4000-8000-000000000001',
  organizer: '10000000-0000-4000-8000-000000000002',
  other: '10000000-0000-4000-8000-000000000003',
  buyer: '10000000-0000-4000-8000-000000000004',
  buyer2: '10000000-0000-4000-8000-000000000005',
  supplier1: '10000000-0000-4000-8000-000000000006',
  supplier2: '10000000-0000-4000-8000-000000000007',
  courier: '10000000-0000-4000-8000-000000000008',
  courier2: '10000000-0000-4000-8000-000000000009',
  pending: '10000000-0000-4000-8000-000000000010',
} as const;

const SUPPLIER = {
  supplier1: '20000000-0000-4000-8000-000000000001',
  supplier2: '20000000-0000-4000-8000-000000000002',
} as const;

const SUPPLIERS = [
  {
    id: SUPPLIER.supplier1,
    userId: USER.supplier1,
    name: 'Посуда и сервировка',
    pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
  },
  {
    id: SUPPLIER.supplier2,
    userId: USER.supplier2,
    name: 'Декор и оформление',
    pickupAddress: 'г. Тестовск, ул. Мастеровая, д. 2',
  },
] as const;

const CATEGORY = {
  dishes: '30000000-0000-4000-8000-000000000001',
  decor: '30000000-0000-4000-8000-000000000002',
  drinks: '30000000-0000-4000-8000-000000000003',
} as const;

const CATEGORIES = [
  { id: CATEGORY.dishes, name: 'Посуда' },
  { id: CATEGORY.decor, name: 'Декор' },
  { id: CATEGORY.drinks, name: 'Напитки' },
] as const;

const UNIT = {
  piece: '40000000-0000-4000-8000-000000000001',
  kg: '40000000-0000-4000-8000-000000000002',
  liter: '40000000-0000-4000-8000-000000000003',
} as const;

const UNITS = [
  { id: UNIT.piece, code: 'шт', name: 'Штука', fractional: false },
  { id: UNIT.kg, code: 'кг', name: 'Килограмм', fractional: true },
  { id: UNIT.liter, code: 'л', name: 'Литр', fractional: true },
] as const;

const PRODUCTS = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    name: 'Стаканы бумажные',
    details: 'Объём 250 мл',
    categoryId: CATEGORY.dishes,
    unitId: UNIT.piece,
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    name: 'Тарелки одноразовые',
    details: 'Диаметр 18 см',
    categoryId: CATEGORY.dishes,
    unitId: UNIT.piece,
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    name: 'Гирлянда бумажная',
    details: null,
    categoryId: CATEGORY.decor,
    unitId: UNIT.piece,
  },
  {
    id: '50000000-0000-4000-8000-000000000004',
    name: 'Вода питьевая',
    details: 'Бутыли 5 л',
    categoryId: CATEGORY.drinks,
    unitId: UNIT.liter,
  },
  {
    id: '50000000-0000-4000-8000-000000000005',
    name: 'Кофе молотый',
    details: 'Арабика, средняя обжарка',
    categoryId: CATEGORY.drinks,
    unitId: UNIT.kg,
  },
  {
    id: '50000000-0000-4000-8000-000000000006',
    name: 'Салфетки бумажные',
    details: 'Белые, 100 шт в упаковке',
    categoryId: CATEGORY.dishes,
    unitId: UNIT.piece,
  },
] as const;

const PRODUCT = {
  cups: PRODUCTS[0].id,
  plates: PRODUCTS[1].id,
  garland: PRODUCTS[2].id,
  water: PRODUCTS[3].id,
  coffee: PRODUCTS[4].id,
  napkins: PRODUCTS[5].id,
} as const;

const EVENT = {
  review: '60000000-0000-4000-8000-000000000001',
  main: '60000000-0000-4000-8000-000000000002',
} as const;

const EVENT_LOCATION_MAIN = 'г. Тестовск, ул. Праздничная, д. 10, зал «Огонёк»';
const EVENT_LOCATION_PARK = 'г. Тестовск, Парк Победы, главная поляна';
const PICKUP_SUPPLIER1 = 'г. Тестовск, ул. Складская, д. 1';
const PICKUP_SUPPLIER2 = 'г. Тестовск, ул. Мастеровая, д. 2';

const REQUEST = {
  review: '70000000-0000-4000-8000-000000000001',
  draft: '70000000-0000-4000-8000-000000000002',
  new: '70000000-0000-4000-8000-000000000003',
  ordered: '70000000-0000-4000-8000-000000000004',
  ready: '70000000-0000-4000-8000-000000000005',
  completed: '70000000-0000-4000-8000-000000000006',
} as const;

const ITEM = {
  reviewPlates: '71000000-0000-4000-8000-000000000001',
  reviewCups: '71000000-0000-4000-8000-000000000002',
  reviewGarland: '71000000-0000-4000-8000-000000000003',
  draftWater: '71000000-0000-4000-8000-000000000011',
  draftCoffee: '71000000-0000-4000-8000-000000000012',
  draftNapkins: '71000000-0000-4000-8000-000000000013',
  newGarland: '71000000-0000-4000-8000-000000000021',
  newBalloons: '71000000-0000-4000-8000-000000000022',
  orderedCups: '71000000-0000-4000-8000-000000000031',
  orderedPlates: '71000000-0000-4000-8000-000000000032',
  readyCups: '71000000-0000-4000-8000-000000000041',
  readyPlates: '71000000-0000-4000-8000-000000000042',
  completedWater: '71000000-0000-4000-8000-000000000051',
  completedCups: '71000000-0000-4000-8000-000000000052',
} as const;

const INVITATION = {
  reviewSupplier1: '72000000-0000-4000-8000-000000000001',
  reviewSupplier2: '72000000-0000-4000-8000-000000000002',
  orderedSupplier1: '72000000-0000-4000-8000-000000000011',
  orderedSupplier2: '72000000-0000-4000-8000-000000000012',
  readySupplier1: '72000000-0000-4000-8000-000000000021',
  completedSupplier1: '72000000-0000-4000-8000-000000000031',
  completedSupplier2: '72000000-0000-4000-8000-000000000032',
} as const;

const OFFER = {
  reviewPlates: '73000000-0000-4000-8000-000000000001',
  reviewCups: '73000000-0000-4000-8000-000000000002',
  reviewGarland: '73000000-0000-4000-8000-000000000003',
  orderedCups: '73000000-0000-4000-8000-000000000011',
  orderedPlates: '73000000-0000-4000-8000-000000000012',
  readyCups: '73000000-0000-4000-8000-000000000021',
  readyPlates: '73000000-0000-4000-8000-000000000022',
  completedWater: '73000000-0000-4000-8000-000000000031',
  completedCups: '73000000-0000-4000-8000-000000000032',
} as const;

const REVISION = {
  review: '74000000-0000-4000-8000-000000000001',
  ordered: '74000000-0000-4000-8000-000000000011',
  ready: '74000000-0000-4000-8000-000000000021',
  completed: '74000000-0000-4000-8000-000000000031',
} as const;

const DECISION = {
  ordered: '75000000-0000-4000-8000-000000000011',
  ready: '75000000-0000-4000-8000-000000000021',
  completed: '75000000-0000-4000-8000-000000000031',
} as const;

const ORDER = {
  ordered: '76000000-0000-4000-8000-000000000011',
  ready: '76000000-0000-4000-8000-000000000021',
  completed: '76000000-0000-4000-8000-000000000031',
} as const;

const ORDER_LINE = {
  orderedCups: '77000000-0000-4000-8000-000000000011',
  orderedPlates: '77000000-0000-4000-8000-000000000012',
  readyCups: '77000000-0000-4000-8000-000000000021',
  readyPlates: '77000000-0000-4000-8000-000000000022',
  completedWater: '77000000-0000-4000-8000-000000000031',
  completedCups: '77000000-0000-4000-8000-000000000032',
} as const;

const PAYMENT = {
  ready: '78000000-0000-4000-8000-000000000021',
  completed: '78000000-0000-4000-8000-000000000031',
} as const;

const PARCEL = {
  readyFirst: '79000000-0000-4000-8000-000000000021',
  readySecond: '79000000-0000-4000-8000-000000000022',
  completed: '79000000-0000-4000-8000-000000000031',
} as const;

const COMMENT = {
  completed: '7a000000-0000-4000-8000-000000000001',
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

function readSeedConfig(): { databaseUrl: string; demoPassword: string } {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL');
  }
  const demoPassword = process.env.DEMO_PASSWORD ?? '';
  if (demoPassword.length < 12 || demoPassword.length > 128) {
    throw new Error('DEMO_PASSWORD must contain from 12 to 128 characters when DEMO_SEED=true');
  }
  return { databaseUrl, demoPassword };
}

interface AuditSeed {
  actorId: string | null;
  entity: string;
  entityId: string;
  action: string;
  changes: Prisma.InputJsonValue;
  traceId: string;
  createdAt: Date;
}

async function main(): Promise<void> {
  if (process.env.DEMO_SEED !== 'true') {
    console.log('Seed skipped: DEMO_SEED is not true');
    return;
  }

  const { databaseUrl, demoPassword } = readSeedConfig();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

  try {
    const existingMarker = await prisma.auditLog.findFirst({
      where: { OR: [{ id: SEED_MARKER_ID }, { action: SEED_MARKER_ACTION }] },
      select: { id: true },
    });
    if (existingMarker) {
      console.log('Seed already applied: demo set SEED_V1 is present');
      return;
    }

    const passwordHashes = await Promise.all(
      USERS.map(() =>
        argon2.hash(demoPassword, {
          type: argon2.argon2id,
          memoryCost: 19456,
          timeCost: 2,
          parallelism: 1,
        }),
      ),
    );
    const now = new Date();
    const days = (offset: number): Date => new Date(now.getTime() + offset * DAY_MS);
    const hoursAfter = (date: Date, hours: number): Date =>
      new Date(date.getTime() + hours * 60 * 60 * 1000);
    const verifiedAt = now;

    const eventReviewStart = days(21);
    const eventMainStart = days(45);

    const reviewDeadline = days(10);
    const reviewSupply1 = days(8);
    const reviewSupply2 = days(7);
    const reviewTerms1 = 'Доставка до площадки включена, разгрузка силами поставщика.';
    const reviewTerms2 = 'Бережная упаковка декора.';

    const orderedDeadline = days(25);
    const orderedSupply = days(20);
    const orderedTerms = 'Самовывоз со склада, доставка включена.';

    const readyDeadline = days(15);
    const readySupply = days(10);
    const readyTerms = 'Доставка до зала, подъём на этаж включён.';

    const completedDeadline = days(-5);
    const completedSupply = days(-8);
    const completedTerms = 'Доставка и разгрузка включены.';

    const reviewSnapshot = {
      requestId: REQUEST.review,
      round: 1,
      deadline: reviewDeadline.toISOString(),
      budgetLimit: '1000.00',
      groups: [
        {
          supplierId: SUPPLIER.supplier2,
          supplierName: 'Декор и оформление',
          pickup: PICKUP_SUPPLIER2,
          delivery: '50.00',
          supplyAt: reviewSupply2.toISOString(),
          terms: reviewTerms2,
          lines: [
            {
              itemId: ITEM.reviewGarland,
              offerId: OFFER.reviewGarland,
              name: 'Гирлянда бумажная',
              details: null,
              unitCode: 'шт',
              quantity: '1.000',
              price: '250.00',
              subtotal: '250.00',
            },
          ],
          total: '300.00',
        },
        {
          supplierId: SUPPLIER.supplier1,
          supplierName: 'Посуда и сервировка',
          pickup: PICKUP_SUPPLIER1,
          delivery: '100.00',
          supplyAt: reviewSupply1.toISOString(),
          terms: reviewTerms1,
          lines: [
            {
              itemId: ITEM.reviewCups,
              offerId: OFFER.reviewCups,
              name: 'Стаканы бумажные',
              details: 'Объём 250 мл',
              unitCode: 'шт',
              quantity: '2.000',
              price: '80.00',
              subtotal: '160.00',
            },
            {
              itemId: ITEM.reviewPlates,
              offerId: OFFER.reviewPlates,
              name: 'Тарелки одноразовые',
              details: 'Диаметр 18 см',
              unitCode: 'шт',
              quantity: '3.000',
              price: '125.50',
              subtotal: '376.50',
            },
          ],
          total: '636.50',
        },
      ],
      total: '936.50',
    };

    const orderedSnapshot = {
      requestId: REQUEST.ordered,
      round: 1,
      deadline: orderedDeadline.toISOString(),
      budgetLimit: '5000.00',
      groups: [
        {
          supplierId: SUPPLIER.supplier1,
          supplierName: 'Посуда и сервировка',
          pickup: PICKUP_SUPPLIER1,
          delivery: '100.00',
          supplyAt: orderedSupply.toISOString(),
          terms: orderedTerms,
          lines: [
            {
              itemId: ITEM.orderedCups,
              offerId: OFFER.orderedCups,
              name: 'Стаканы бумажные',
              details: 'Объём 250 мл',
              unitCode: 'шт',
              quantity: '50.000',
              price: '12.00',
              subtotal: '600.00',
            },
            {
              itemId: ITEM.orderedPlates,
              offerId: OFFER.orderedPlates,
              name: 'Тарелки одноразовые',
              details: 'Диаметр 18 см',
              unitCode: 'шт',
              quantity: '30.000',
              price: '20.00',
              subtotal: '600.00',
            },
          ],
          total: '1300.00',
        },
      ],
      total: '1300.00',
    };

    const readySnapshot = {
      requestId: REQUEST.ready,
      round: 1,
      deadline: readyDeadline.toISOString(),
      budgetLimit: '8000.00',
      groups: [
        {
          supplierId: SUPPLIER.supplier1,
          supplierName: 'Посуда и сервировка',
          pickup: PICKUP_SUPPLIER1,
          delivery: '100.00',
          supplyAt: readySupply.toISOString(),
          terms: readyTerms,
          lines: [
            {
              itemId: ITEM.readyCups,
              offerId: OFFER.readyCups,
              name: 'Стаканы бумажные',
              details: 'Объём 250 мл',
              unitCode: 'шт',
              quantity: '5.000',
              price: '100.00',
              subtotal: '500.00',
            },
            {
              itemId: ITEM.readyPlates,
              offerId: OFFER.readyPlates,
              name: 'Тарелки одноразовые',
              details: 'Диаметр 18 см',
              unitCode: 'шт',
              quantity: '4.000',
              price: '120.00',
              subtotal: '480.00',
            },
          ],
          total: '1080.00',
        },
      ],
      total: '1080.00',
    };

    const completedSnapshot = {
      requestId: REQUEST.completed,
      round: 1,
      deadline: completedDeadline.toISOString(),
      budgetLimit: '6000.00',
      groups: [
        {
          supplierId: SUPPLIER.supplier1,
          supplierName: 'Посуда и сервировка',
          pickup: PICKUP_SUPPLIER1,
          delivery: '200.00',
          supplyAt: completedSupply.toISOString(),
          terms: completedTerms,
          lines: [
            {
              itemId: ITEM.completedWater,
              offerId: OFFER.completedWater,
              name: 'Вода питьевая',
              details: 'Бутыли 5 л',
              unitCode: 'л',
              quantity: '20.000',
              price: '50.00',
              subtotal: '1000.00',
            },
            {
              itemId: ITEM.completedCups,
              offerId: OFFER.completedCups,
              name: 'Стаканы бумажные',
              details: 'Объём 250 мл',
              unitCode: 'шт',
              quantity: '100.000',
              price: '10.00',
              subtotal: '1000.00',
            },
          ],
          total: '2200.00',
        },
      ],
      total: '2200.00',
    };

    const auditEntries: AuditSeed[] = [
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'submit',
        changes: { to: 'NEW' },
        traceId: 'seed-review',
        createdAt: days(-4),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'claim',
        changes: { to: 'COLLECTING' },
        traceId: 'seed-review',
        createdAt: days(-4),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'invitations.sent',
        changes: { supplierIds: [SUPPLIER.supplier1, SUPPLIER.supplier2] },
        traceId: 'seed-review',
        createdAt: days(-4),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'invitation.answered',
        changes: { supplierId: SUPPLIER.supplier1 },
        traceId: 'seed-review',
        createdAt: days(-3),
      },
      {
        actorId: USER.supplier2,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'invitation.answered',
        changes: { supplierId: SUPPLIER.supplier2 },
        traceId: 'seed-review',
        createdAt: days(-3),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.review,
        action: 'review.submitted',
        changes: { revisionNo: 1, total: '936.50' },
        traceId: 'seed-review',
        createdAt: days(-2),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.draft,
        action: 'create',
        changes: { status: 'DRAFT' },
        traceId: 'seed-draft',
        createdAt: days(-1),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.new,
        action: 'submit',
        changes: { to: 'NEW' },
        traceId: 'seed-new',
        createdAt: days(-1),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'submit',
        changes: { to: 'NEW' },
        traceId: 'seed-ordered',
        createdAt: days(-6),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'claim',
        changes: { to: 'COLLECTING' },
        traceId: 'seed-ordered',
        createdAt: days(-6),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'invitations.sent',
        changes: { supplierIds: [SUPPLIER.supplier1, SUPPLIER.supplier2] },
        traceId: 'seed-ordered',
        createdAt: days(-5),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'invitation.answered',
        changes: { supplierId: SUPPLIER.supplier1 },
        traceId: 'seed-ordered',
        createdAt: days(-4),
      },
      {
        actorId: USER.supplier2,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'invitation.declined',
        changes: { supplierId: SUPPLIER.supplier2 },
        traceId: 'seed-ordered',
        createdAt: days(-4),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'review.submitted',
        changes: { revisionNo: 1, total: '1300.00' },
        traceId: 'seed-ordered',
        createdAt: days(-3),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'approval.approved',
        changes: { revisionNo: 1, total: '1300.00' },
        traceId: 'seed-ordered',
        createdAt: days(-3),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ordered,
        action: 'orders.created',
        changes: { orders: 1 },
        traceId: 'seed-ordered',
        createdAt: days(-3),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'submit',
        changes: { to: 'NEW' },
        traceId: 'seed-ready',
        createdAt: days(-9),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'claim',
        changes: { to: 'COLLECTING' },
        traceId: 'seed-ready',
        createdAt: days(-9),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'invitations.sent',
        changes: { supplierIds: [SUPPLIER.supplier1] },
        traceId: 'seed-ready',
        createdAt: days(-8),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'invitation.answered',
        changes: { supplierId: SUPPLIER.supplier1 },
        traceId: 'seed-ready',
        createdAt: days(-7),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'review.submitted',
        changes: { revisionNo: 1, total: '1080.00' },
        traceId: 'seed-ready',
        createdAt: days(-5),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'approval.approved',
        changes: { revisionNo: 1, total: '1080.00' },
        traceId: 'seed-ready',
        createdAt: days(-5),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.ready,
        action: 'orders.created',
        changes: { orders: 1 },
        traceId: 'seed-ready',
        createdAt: days(-5),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseOrder',
        entityId: ORDER.ready,
        action: 'order.paid',
        changes: { amount: '1080.00', to: 'PAID' },
        traceId: 'seed-ready',
        createdAt: days(-4),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseOrder',
        entityId: ORDER.ready,
        action: 'order.packing',
        changes: { to: 'PACKING' },
        traceId: 'seed-ready',
        createdAt: days(-3),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseOrder',
        entityId: ORDER.ready,
        action: 'order.ready',
        changes: { to: 'READY', parcels: 2 },
        traceId: 'seed-ready',
        createdAt: days(-2),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'submit',
        changes: { to: 'NEW' },
        traceId: 'seed-completed',
        createdAt: days(-20),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'claim',
        changes: { to: 'COLLECTING' },
        traceId: 'seed-completed',
        createdAt: days(-20),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'invitations.sent',
        changes: { supplierIds: [SUPPLIER.supplier1, SUPPLIER.supplier2] },
        traceId: 'seed-completed',
        createdAt: days(-15),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'invitation.answered',
        changes: { supplierId: SUPPLIER.supplier1 },
        traceId: 'seed-completed',
        createdAt: days(-14),
      },
      {
        actorId: USER.supplier2,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'invitation.declined',
        changes: { supplierId: SUPPLIER.supplier2 },
        traceId: 'seed-completed',
        createdAt: days(-14),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'review.submitted',
        changes: { revisionNo: 1, total: '2200.00' },
        traceId: 'seed-completed',
        createdAt: days(-10),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'approval.approved',
        changes: { revisionNo: 1, total: '2200.00' },
        traceId: 'seed-completed',
        createdAt: days(-10),
      },
      {
        actorId: USER.buyer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'orders.created',
        changes: { orders: 1 },
        traceId: 'seed-completed',
        createdAt: days(-10),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'order.paid',
        changes: { amount: '2200.00', to: 'PAID' },
        traceId: 'seed-completed',
        createdAt: days(-8),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'order.packing',
        changes: { to: 'PACKING' },
        traceId: 'seed-completed',
        createdAt: days(-7),
      },
      {
        actorId: USER.supplier1,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'order.ready',
        changes: { to: 'READY', parcels: 1 },
        traceId: 'seed-completed',
        createdAt: days(-6),
      },
      {
        actorId: USER.courier,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'order.claimed',
        changes: { courierId: USER.courier },
        traceId: 'seed-completed',
        createdAt: days(-5),
      },
      {
        actorId: USER.courier,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'parcel.picked_up',
        changes: { parcelId: PARCEL.completed },
        traceId: 'seed-completed',
        createdAt: days(-4),
      },
      {
        actorId: USER.courier,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'parcel.delivered',
        changes: { parcelId: PARCEL.completed },
        traceId: 'seed-completed',
        createdAt: days(-3),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseOrder',
        entityId: ORDER.completed,
        action: 'parcel.accepted',
        changes: { parcelId: PARCEL.completed },
        traceId: 'seed-completed',
        createdAt: days(-2),
      },
      {
        actorId: USER.organizer,
        entity: 'PurchaseRequest',
        entityId: REQUEST.completed,
        action: 'comment.added',
        changes: { commentId: COMMENT.completed },
        traceId: 'seed-completed',
        createdAt: days(-2),
      },
    ];

    await prisma.$transaction(
      async (tx) => {
        for (const [index, user] of USERS.entries()) {
          await tx.user.upsert({
            where: { email: user.email },
            create: {
              id: user.id,
              email: user.email,
              passwordHash: passwordHashes[index] ?? '',
              fullName: user.fullName,
              role: user.role,
              status: user.status,
              verifiedAt,
            },
            update: {},
          });
        }

        for (const supplier of SUPPLIERS) {
          await tx.supplier.upsert({
            where: { userId: supplier.userId },
            create: {
              id: supplier.id,
              userId: supplier.userId,
              name: supplier.name,
              pickupAddress: supplier.pickupAddress,
            },
            update: {},
          });
        }

        for (const category of CATEGORIES) {
          await tx.category.upsert({
            where: { id: category.id },
            create: { id: category.id, name: category.name },
            update: {},
          });
        }

        for (const unit of UNITS) {
          await tx.unit.upsert({
            where: { id: unit.id },
            create: {
              id: unit.id,
              code: unit.code,
              name: unit.name,
              fractional: unit.fractional,
            },
            update: {},
          });
        }

        for (const product of PRODUCTS) {
          await tx.product.upsert({
            where: { id: product.id },
            create: {
              id: product.id,
              name: product.name,
              details: product.details,
              categoryId: product.categoryId,
              unitId: product.unitId,
            },
            update: {},
          });
        }

        await tx.event.upsert({
          where: { id: EVENT.review },
          create: {
            id: EVENT.review,
            organizerId: USER.organizer,
            name: 'Городской пикник «Четверочка»',
            description: 'Демонстрационное мероприятие для согласования сметы 936.50 из BR-05.',
            type: 'Праздник на открытом воздухе',
            location: EVENT_LOCATION_PARK,
            startAt: eventReviewStart,
            endAt: hoursAfter(eventReviewStart, 6),
            budget: '1000.00',
            status: 'ACTIVE',
            version: 1,
            createdAt: days(-10),
            updatedAt: days(-10),
          },
          update: {},
        });

        await tx.event.upsert({
          where: { id: EVENT.main },
          create: {
            id: EVENT.main,
            organizerId: USER.organizer,
            name: 'Благотворительный вечер «Тёплый вечер»',
            description: 'Демонстрационное мероприятие с примерами заявок на всех этапах.',
            type: 'Благотворительный вечер',
            location: EVENT_LOCATION_MAIN,
            startAt: eventMainStart,
            endAt: hoursAfter(eventMainStart, 8),
            budget: '50000.00',
            status: 'ACTIVE',
            version: 1,
            createdAt: days(-10),
            updatedAt: days(-10),
          },
          update: {},
        });

        const requestRows = [
          {
            id: REQUEST.review,
            eventId: EVENT.review,
            purchaserId: USER.buyer,
            title: 'Посуда и декор для пикника',
            deadline: reviewDeadline,
            budgetLimit: '1000.00',
            note: 'Смета 936.50 из BR-05: 636.50 у поставщика посуды и 300.00 у поставщика декора.',
            status: 'REVIEW' as const,
            round: 1,
            revisionNo: 1,
            committed: '0.00',
            version: 8,
            createdAt: days(-5),
            updatedAt: days(-2),
          },
          {
            id: REQUEST.draft,
            eventId: EVENT.main,
            purchaserId: null,
            title: 'Закупка напитков для вечера',
            deadline: days(20),
            budgetLimit: '15000.00',
            note: 'Черновик: дополнить позиции перед публикацией.',
            status: 'DRAFT' as const,
            round: 1,
            revisionNo: 0,
            committed: '0.00',
            version: 3,
            createdAt: days(-1),
            updatedAt: days(-1),
          },
          {
            id: REQUEST.new,
            eventId: EVENT.main,
            purchaserId: null,
            title: 'Оформление сцены и фотозоны',
            deadline: days(18),
            budgetLimit: '12000.00',
            note: 'Требуется доставка до зала «Огонёк».',
            status: 'NEW' as const,
            round: 1,
            revisionNo: 0,
            committed: '0.00',
            version: 3,
            createdAt: days(-2),
            updatedAt: days(-1),
          },
          {
            id: REQUEST.ordered,
            eventId: EVENT.main,
            purchaserId: USER.buyer,
            title: 'Фуршетная посуда для вечера',
            deadline: orderedDeadline,
            budgetLimit: '5000.00',
            note: 'Заказ ожидает оплаты организатором.',
            status: 'ORDERED' as const,
            round: 1,
            revisionNo: 1,
            committed: '1300.00',
            version: 7,
            createdAt: days(-6),
            updatedAt: days(-3),
          },
          {
            id: REQUEST.ready,
            eventId: EVENT.main,
            purchaserId: USER.buyer,
            title: 'Готовая доставка посуды',
            deadline: readyDeadline,
            budgetLimit: '8000.00',
            note: 'Заказ оплачен, упакован в две посылки и свободен для курьера.',
            status: 'ORDERED' as const,
            round: 1,
            revisionNo: 1,
            committed: '1080.00',
            version: 9,
            createdAt: days(-9),
            updatedAt: days(-2),
          },
          {
            id: REQUEST.completed,
            eventId: EVENT.main,
            purchaserId: USER.buyer,
            title: 'Напитки и посуда для прошедшего вечера',
            deadline: completedDeadline,
            budgetLimit: '6000.00',
            note: 'Заявка завершена: все посылки приняты, оплата выполнена.',
            status: 'COMPLETED' as const,
            round: 1,
            revisionNo: 1,
            committed: '2200.00',
            version: 12,
            createdAt: days(-20),
            updatedAt: days(-2),
          },
        ];

        for (const request of requestRows) {
          await tx.purchaseRequest.upsert({
            where: { id: request.id },
            create: request,
            update: {},
          });
        }

        const itemRows = [
          {
            id: ITEM.reviewPlates,
            requestId: REQUEST.review,
            productId: PRODUCT.plates,
            name: 'Тарелки одноразовые',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '3.000',
            details: 'Диаметр 18 см',
          },
          {
            id: ITEM.reviewCups,
            requestId: REQUEST.review,
            productId: PRODUCT.cups,
            name: 'Стаканы бумажные',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '2.000',
            details: 'Объём 250 мл',
          },
          {
            id: ITEM.reviewGarland,
            requestId: REQUEST.review,
            productId: PRODUCT.garland,
            name: 'Гирлянда бумажная',
            categoryId: CATEGORY.decor,
            unitId: UNIT.piece,
            quantity: '1.000',
            details: null,
          },
          {
            id: ITEM.draftWater,
            requestId: REQUEST.draft,
            productId: PRODUCT.water,
            name: 'Вода питьевая',
            categoryId: CATEGORY.drinks,
            unitId: UNIT.liter,
            quantity: '40.000',
            details: 'Бутыли 5 л',
          },
          {
            id: ITEM.draftCoffee,
            requestId: REQUEST.draft,
            productId: PRODUCT.coffee,
            name: 'Кофе молотый',
            categoryId: CATEGORY.drinks,
            unitId: UNIT.kg,
            quantity: '2.500',
            details: 'Арабика, средняя обжарка',
          },
          {
            id: ITEM.draftNapkins,
            requestId: REQUEST.draft,
            productId: PRODUCT.napkins,
            name: 'Салфетки бумажные',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '200.000',
            details: 'Белые, 100 шт в упаковке',
          },
          {
            id: ITEM.newGarland,
            requestId: REQUEST.new,
            productId: PRODUCT.garland,
            name: 'Гирлянда бумажная',
            categoryId: CATEGORY.decor,
            unitId: UNIT.piece,
            quantity: '20.000',
            details: null,
          },
          {
            id: ITEM.newBalloons,
            requestId: REQUEST.new,
            productId: null,
            name: 'Шары воздушные',
            categoryId: CATEGORY.decor,
            unitId: UNIT.piece,
            quantity: '50.000',
            details: 'Набор разных цветов',
          },
          {
            id: ITEM.orderedCups,
            requestId: REQUEST.ordered,
            productId: PRODUCT.cups,
            name: 'Стаканы бумажные',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '50.000',
            details: 'Объём 250 мл',
          },
          {
            id: ITEM.orderedPlates,
            requestId: REQUEST.ordered,
            productId: PRODUCT.plates,
            name: 'Тарелки одноразовые',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '30.000',
            details: 'Диаметр 18 см',
          },
          {
            id: ITEM.readyCups,
            requestId: REQUEST.ready,
            productId: PRODUCT.cups,
            name: 'Стаканы бумажные',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '5.000',
            details: 'Объём 250 мл',
          },
          {
            id: ITEM.readyPlates,
            requestId: REQUEST.ready,
            productId: PRODUCT.plates,
            name: 'Тарелки одноразовые',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '4.000',
            details: 'Диаметр 18 см',
          },
          {
            id: ITEM.completedWater,
            requestId: REQUEST.completed,
            productId: PRODUCT.water,
            name: 'Вода питьевая',
            categoryId: CATEGORY.drinks,
            unitId: UNIT.liter,
            quantity: '20.000',
            details: 'Бутыли 5 л',
          },
          {
            id: ITEM.completedCups,
            requestId: REQUEST.completed,
            productId: PRODUCT.cups,
            name: 'Стаканы бумажные',
            categoryId: CATEGORY.dishes,
            unitId: UNIT.piece,
            quantity: '100.000',
            details: 'Объём 250 мл',
          },
        ];

        for (const item of itemRows) {
          await tx.item.upsert({
            where: { id: item.id },
            create: item,
            update: {},
          });
        }

        const invitationRows = [
          {
            id: INVITATION.reviewSupplier1,
            requestId: REQUEST.review,
            supplierId: SUPPLIER.supplier1,
            round: 1,
            status: 'ANSWERED' as const,
            delivery: '100.00',
            terms: reviewTerms1,
            expiresAt: days(5),
            supplyAt: reviewSupply1,
            createdAt: days(-4),
            version: 2,
          },
          {
            id: INVITATION.reviewSupplier2,
            requestId: REQUEST.review,
            supplierId: SUPPLIER.supplier2,
            round: 1,
            status: 'ANSWERED' as const,
            delivery: '50.00',
            terms: reviewTerms2,
            expiresAt: days(5),
            supplyAt: reviewSupply2,
            createdAt: days(-4),
            version: 2,
          },
          {
            id: INVITATION.orderedSupplier1,
            requestId: REQUEST.ordered,
            supplierId: SUPPLIER.supplier1,
            round: 1,
            status: 'ANSWERED' as const,
            delivery: '100.00',
            terms: orderedTerms,
            expiresAt: days(15),
            supplyAt: orderedSupply,
            createdAt: days(-5),
            version: 2,
          },
          {
            id: INVITATION.orderedSupplier2,
            requestId: REQUEST.ordered,
            supplierId: SUPPLIER.supplier2,
            round: 1,
            status: 'DECLINED' as const,
            delivery: '0.00',
            terms: null,
            expiresAt: days(15),
            supplyAt: null,
            createdAt: days(-5),
            version: 2,
          },
          {
            id: INVITATION.readySupplier1,
            requestId: REQUEST.ready,
            supplierId: SUPPLIER.supplier1,
            round: 1,
            status: 'ANSWERED' as const,
            delivery: '100.00',
            terms: readyTerms,
            expiresAt: days(8),
            supplyAt: readySupply,
            createdAt: days(-8),
            version: 2,
          },
          {
            id: INVITATION.completedSupplier1,
            requestId: REQUEST.completed,
            supplierId: SUPPLIER.supplier1,
            round: 1,
            status: 'ANSWERED' as const,
            delivery: '200.00',
            terms: completedTerms,
            expiresAt: days(-12),
            supplyAt: completedSupply,
            createdAt: days(-15),
            version: 2,
          },
          {
            id: INVITATION.completedSupplier2,
            requestId: REQUEST.completed,
            supplierId: SUPPLIER.supplier2,
            round: 1,
            status: 'DECLINED' as const,
            delivery: '0.00',
            terms: null,
            expiresAt: days(-12),
            supplyAt: null,
            createdAt: days(-15),
            version: 2,
          },
        ];

        for (const invitation of invitationRows) {
          await tx.invitation.upsert({
            where: {
              requestId_supplierId_round: {
                requestId: invitation.requestId,
                supplierId: invitation.supplierId,
                round: invitation.round,
              },
            },
            create: invitation,
            update: {},
          });
        }

        const offerRows = [
          {
            id: OFFER.reviewPlates,
            invitationId: INVITATION.reviewSupplier1,
            itemId: ITEM.reviewPlates,
            price: '125.50',
          },
          {
            id: OFFER.reviewCups,
            invitationId: INVITATION.reviewSupplier1,
            itemId: ITEM.reviewCups,
            price: '80.00',
          },
          {
            id: OFFER.reviewGarland,
            invitationId: INVITATION.reviewSupplier2,
            itemId: ITEM.reviewGarland,
            price: '250.00',
          },
          {
            id: OFFER.orderedCups,
            invitationId: INVITATION.orderedSupplier1,
            itemId: ITEM.orderedCups,
            price: '12.00',
          },
          {
            id: OFFER.orderedPlates,
            invitationId: INVITATION.orderedSupplier1,
            itemId: ITEM.orderedPlates,
            price: '20.00',
          },
          {
            id: OFFER.readyCups,
            invitationId: INVITATION.readySupplier1,
            itemId: ITEM.readyCups,
            price: '100.00',
          },
          {
            id: OFFER.readyPlates,
            invitationId: INVITATION.readySupplier1,
            itemId: ITEM.readyPlates,
            price: '120.00',
          },
          {
            id: OFFER.completedWater,
            invitationId: INVITATION.completedSupplier1,
            itemId: ITEM.completedWater,
            price: '50.00',
          },
          {
            id: OFFER.completedCups,
            invitationId: INVITATION.completedSupplier1,
            itemId: ITEM.completedCups,
            price: '10.00',
          },
        ];

        for (const offer of offerRows) {
          await tx.offer.upsert({
            where: {
              invitationId_itemId: {
                invitationId: offer.invitationId,
                itemId: offer.itemId,
              },
            },
            create: offer,
            update: {},
          });
        }

        const revisionRows = [
          {
            id: REVISION.review,
            requestId: REQUEST.review,
            number: 1,
            authorId: USER.buyer,
            snapshot: reviewSnapshot,
            total: '936.50',
            createdAt: days(-2),
          },
          {
            id: REVISION.ordered,
            requestId: REQUEST.ordered,
            number: 1,
            authorId: USER.buyer,
            snapshot: orderedSnapshot,
            total: '1300.00',
            createdAt: days(-3),
          },
          {
            id: REVISION.ready,
            requestId: REQUEST.ready,
            number: 1,
            authorId: USER.buyer,
            snapshot: readySnapshot,
            total: '1080.00',
            createdAt: days(-5),
          },
          {
            id: REVISION.completed,
            requestId: REQUEST.completed,
            number: 1,
            authorId: USER.buyer,
            snapshot: completedSnapshot,
            total: '2200.00',
            createdAt: days(-10),
          },
        ];

        for (const revision of revisionRows) {
          await tx.revision.upsert({
            where: { requestId_number: { requestId: revision.requestId, number: revision.number } },
            create: revision,
            update: {},
          });
        }

        const decisionRows = [
          {
            id: DECISION.ordered,
            revisionId: REVISION.ordered,
            actorId: USER.organizer,
            kind: 'APPROVE' as const,
            reason: null,
            createdAt: days(-3),
          },
          {
            id: DECISION.ready,
            revisionId: REVISION.ready,
            actorId: USER.organizer,
            kind: 'APPROVE' as const,
            reason: null,
            createdAt: days(-5),
          },
          {
            id: DECISION.completed,
            revisionId: REVISION.completed,
            actorId: USER.organizer,
            kind: 'APPROVE' as const,
            reason: null,
            createdAt: days(-10),
          },
        ];

        for (const decision of decisionRows) {
          await tx.decision.upsert({
            where: {
              revisionId_kind: { revisionId: decision.revisionId, kind: decision.kind },
            },
            create: decision,
            update: {},
          });
        }

        const orderRows = [
          {
            id: ORDER.ordered,
            revisionId: REVISION.ordered,
            supplierId: SUPPLIER.supplier1,
            courierId: null,
            pickup: PICKUP_SUPPLIER1,
            destination: EVENT_LOCATION_MAIN,
            delivery: '100.00',
            total: '1300.00',
            status: 'AWAITING_PAYMENT' as const,
            version: 1,
            createdAt: days(-3),
            updatedAt: days(-3),
          },
          {
            id: ORDER.ready,
            revisionId: REVISION.ready,
            supplierId: SUPPLIER.supplier1,
            courierId: null,
            pickup: PICKUP_SUPPLIER1,
            destination: EVENT_LOCATION_MAIN,
            delivery: '100.00',
            total: '1080.00',
            status: 'READY' as const,
            version: 4,
            createdAt: days(-5),
            updatedAt: days(-2),
          },
          {
            id: ORDER.completed,
            revisionId: REVISION.completed,
            supplierId: SUPPLIER.supplier1,
            courierId: USER.courier,
            pickup: PICKUP_SUPPLIER1,
            destination: EVENT_LOCATION_MAIN,
            delivery: '200.00',
            total: '2200.00',
            status: 'ACCEPTED' as const,
            version: 7,
            createdAt: days(-10),
            updatedAt: days(-2),
          },
        ];

        for (const order of orderRows) {
          await tx.purchaseOrder.upsert({
            where: {
              revisionId_supplierId: {
                revisionId: order.revisionId,
                supplierId: order.supplierId,
              },
            },
            create: order,
            update: {},
          });
        }

        const orderLineRows = [
          {
            id: ORDER_LINE.orderedCups,
            orderId: ORDER.ordered,
            offerId: OFFER.orderedCups,
            name: 'Стаканы бумажные',
            unitCode: 'шт',
            quantity: '50.000',
            price: '12.00',
            subtotal: '600.00',
          },
          {
            id: ORDER_LINE.orderedPlates,
            orderId: ORDER.ordered,
            offerId: OFFER.orderedPlates,
            name: 'Тарелки одноразовые',
            unitCode: 'шт',
            quantity: '30.000',
            price: '20.00',
            subtotal: '600.00',
          },
          {
            id: ORDER_LINE.readyCups,
            orderId: ORDER.ready,
            offerId: OFFER.readyCups,
            name: 'Стаканы бумажные',
            unitCode: 'шт',
            quantity: '5.000',
            price: '100.00',
            subtotal: '500.00',
          },
          {
            id: ORDER_LINE.readyPlates,
            orderId: ORDER.ready,
            offerId: OFFER.readyPlates,
            name: 'Тарелки одноразовые',
            unitCode: 'шт',
            quantity: '4.000',
            price: '120.00',
            subtotal: '480.00',
          },
          {
            id: ORDER_LINE.completedWater,
            orderId: ORDER.completed,
            offerId: OFFER.completedWater,
            name: 'Вода питьевая',
            unitCode: 'л',
            quantity: '20.000',
            price: '50.00',
            subtotal: '1000.00',
          },
          {
            id: ORDER_LINE.completedCups,
            orderId: ORDER.completed,
            offerId: OFFER.completedCups,
            name: 'Стаканы бумажные',
            unitCode: 'шт',
            quantity: '100.000',
            price: '10.00',
            subtotal: '1000.00',
          },
        ];

        for (const line of orderLineRows) {
          await tx.orderLine.upsert({
            where: { offerId: line.offerId },
            create: line,
            update: {},
          });
        }

        const paymentRows = [
          {
            id: PAYMENT.ready,
            orderId: ORDER.ready,
            actorId: USER.organizer,
            amount: '1080.00',
            requestKey: '78000000-0000-4000-8000-000000000021',
            paidAt: days(-4),
          },
          {
            id: PAYMENT.completed,
            orderId: ORDER.completed,
            actorId: USER.organizer,
            amount: '2200.00',
            requestKey: '78000000-0000-4000-8000-000000000031',
            paidAt: days(-8),
          },
        ];

        for (const payment of paymentRows) {
          await tx.payment.upsert({
            where: { orderId: payment.orderId },
            create: payment,
            update: {},
          });
        }

        const parcelRows = [
          {
            id: PARCEL.readyFirst,
            orderId: ORDER.ready,
            number: 1,
            status: 'PREPARED' as const,
            version: 1,
            pickedAt: null,
            deliveredAt: null,
            acceptedAt: null,
            acceptedById: null,
          },
          {
            id: PARCEL.readySecond,
            orderId: ORDER.ready,
            number: 2,
            status: 'PREPARED' as const,
            version: 1,
            pickedAt: null,
            deliveredAt: null,
            acceptedAt: null,
            acceptedById: null,
          },
          {
            id: PARCEL.completed,
            orderId: ORDER.completed,
            number: 1,
            status: 'ACCEPTED' as const,
            version: 4,
            pickedAt: days(-4),
            deliveredAt: days(-3),
            acceptedAt: days(-2),
            acceptedById: USER.organizer,
          },
        ];

        for (const parcel of parcelRows) {
          await tx.parcel.upsert({
            where: { orderId_number: { orderId: parcel.orderId, number: parcel.number } },
            create: parcel,
            update: {},
          });
        }

        const parcelLineRows = [
          {
            parcelId: PARCEL.readyFirst,
            orderLineId: ORDER_LINE.readyCups,
            quantity: '2.000',
          },
          {
            parcelId: PARCEL.readyFirst,
            orderLineId: ORDER_LINE.readyPlates,
            quantity: '2.000',
          },
          {
            parcelId: PARCEL.readySecond,
            orderLineId: ORDER_LINE.readyCups,
            quantity: '3.000',
          },
          {
            parcelId: PARCEL.readySecond,
            orderLineId: ORDER_LINE.readyPlates,
            quantity: '2.000',
          },
          {
            parcelId: PARCEL.completed,
            orderLineId: ORDER_LINE.completedWater,
            quantity: '20.000',
          },
          {
            parcelId: PARCEL.completed,
            orderLineId: ORDER_LINE.completedCups,
            quantity: '100.000',
          },
        ];

        for (const line of parcelLineRows) {
          await tx.parcelLine.upsert({
            where: {
              parcelId_orderLineId: {
                parcelId: line.parcelId,
                orderLineId: line.orderLineId,
              },
            },
            create: line,
            update: {},
          });
        }

        await tx.comment.upsert({
          where: { id: COMMENT.completed },
          create: {
            id: COMMENT.completed,
            requestId: REQUEST.completed,
            authorId: USER.organizer,
            text: 'Посылка принята без замечаний, заявка завершена.',
            createdAt: days(-2),
          },
          update: {},
        });

        const seededAuditCount = auditEntries.length;
        for (const [index, entry] of auditEntries.entries()) {
          const id = `80000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
          await tx.auditLog.upsert({
            where: { id },
            create: {
              id,
              actorId: entry.actorId,
              entity: entry.entity,
              entityId: entry.entityId,
              action: entry.action,
              changes: entry.changes,
              traceId: entry.traceId,
              createdAt: entry.createdAt,
            },
            update: {},
          });
        }

        await tx.auditLog.upsert({
          where: { id: SEED_MARKER_ID },
          create: {
            id: SEED_MARKER_ID,
            actorId: null,
            entity: 'System',
            entityId: SEED_MARKER_ID,
            action: SEED_MARKER_ACTION,
            changes: {
              users: USERS.length,
              categories: CATEGORIES.length,
              units: UNITS.length,
              products: PRODUCTS.length,
              events: 2,
              requests: requestRows.length,
              orders: orderRows.length,
              payments: paymentRows.length,
              auditEntries: seededAuditCount,
            },
            traceId: 'seed',
          },
          update: {},
        });
      },
      { timeout: 30_000 },
    );

    console.log('Seed applied: full demo set SEED_V1 created');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
