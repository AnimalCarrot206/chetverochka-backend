import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { PrismaClient } from '../src/generated/prisma/client.js';

const SEED_MARKER_ID = '00000000-0000-4000-8000-000000000001';
const SEED_MARKER_ACTION = 'SEED_BASE_V1';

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

const SUPPLIERS = [
  {
    id: '20000000-0000-4000-8000-000000000001',
    userId: '10000000-0000-4000-8000-000000000006',
    name: 'Посуда и сервировка',
    pickupAddress: 'г. Тестовск, ул. Складская, д. 1',
  },
  {
    id: '20000000-0000-4000-8000-000000000002',
    userId: '10000000-0000-4000-8000-000000000007',
    name: 'Декор и оформление',
    pickupAddress: 'г. Тестовск, ул. Мастеровая, д. 2',
  },
] as const;

const CATEGORIES = [
  { id: '30000000-0000-4000-8000-000000000001', name: 'Посуда' },
  { id: '30000000-0000-4000-8000-000000000002', name: 'Декор' },
  { id: '30000000-0000-4000-8000-000000000003', name: 'Напитки' },
] as const;

const UNITS = [
  { id: '40000000-0000-4000-8000-000000000001', code: 'шт', name: 'Штука', fractional: false },
  { id: '40000000-0000-4000-8000-000000000002', code: 'кг', name: 'Килограмм', fractional: true },
  { id: '40000000-0000-4000-8000-000000000003', code: 'л', name: 'Литр', fractional: true },
] as const;

const PRODUCTS = [
  {
    id: '50000000-0000-4000-8000-000000000001',
    name: 'Стаканы бумажные',
    details: 'Объём 250 мл',
    categoryId: '30000000-0000-4000-8000-000000000001',
    unitId: '40000000-0000-4000-8000-000000000001',
  },
  {
    id: '50000000-0000-4000-8000-000000000002',
    name: 'Тарелки одноразовые',
    details: 'Диаметр 18 см',
    categoryId: '30000000-0000-4000-8000-000000000001',
    unitId: '40000000-0000-4000-8000-000000000001',
  },
  {
    id: '50000000-0000-4000-8000-000000000003',
    name: 'Гирлянда бумажная',
    details: null,
    categoryId: '30000000-0000-4000-8000-000000000002',
    unitId: '40000000-0000-4000-8000-000000000001',
  },
  {
    id: '50000000-0000-4000-8000-000000000004',
    name: 'Вода питьевая',
    details: 'Бутыли 5 л',
    categoryId: '30000000-0000-4000-8000-000000000003',
    unitId: '40000000-0000-4000-8000-000000000003',
  },
] as const;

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

async function main(): Promise<void> {
  if (process.env.DEMO_SEED !== 'true') {
    console.log('Seed skipped: DEMO_SEED is not true');
    return;
  }

  const { databaseUrl, demoPassword } = readSeedConfig();
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });

  try {
    const existingMarker = await prisma.auditLog.findUnique({ where: { id: SEED_MARKER_ID } });
    if (existingMarker) {
      console.log('Seed already applied: base demo set is present');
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
    const verifiedAt = new Date();

    await prisma.$transaction(async (tx) => {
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

      await tx.auditLog.upsert({
        where: { id: SEED_MARKER_ID },
        create: {
          id: SEED_MARKER_ID,
          actorId: null,
          entity: 'System',
          entityId: SEED_MARKER_ID,
          action: SEED_MARKER_ACTION,
          changes: { users: USERS.length, categories: CATEGORIES.length, units: UNITS.length },
          traceId: 'seed',
        },
        update: {},
      });
    });

    console.log('Seed applied: base demo set created');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
