import { execSync } from 'node:child_process';
import type { PrismaClient } from '../../src/generated/prisma/client.js';
import { createTestPrisma, truncateAll } from './helpers.js';

describe('seed', () => {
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

  it('is idempotent on repeated runs', async () => {
    const seedEnv = {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      DEMO_SEED: 'true',
      DEMO_PASSWORD: 'DemoPassword-2026!',
    };
    execSync('pnpm exec tsx prisma/seed.ts', {
      cwd: process.cwd(),
      env: seedEnv,
      stdio: 'pipe',
    });
    execSync('pnpm exec tsx prisma/seed.ts', {
      cwd: process.cwd(),
      env: seedEnv,
      stdio: 'pipe',
    });

    const [users, suppliers, categories, units, products, audit] = await Promise.all([
      prisma.user.count(),
      prisma.supplier.count(),
      prisma.category.count(),
      prisma.unit.count(),
      prisma.product.count(),
      prisma.auditLog.count(),
    ]);
    expect({ users, suppliers, categories, units, products, audit }).toEqual({
      users: 10,
      suppliers: 2,
      categories: 3,
      units: 3,
      products: 4,
      audit: 1,
    });

    const statuses = await prisma.user.findMany({
      select: { email: true, role: true, status: true },
      orderBy: { email: 'asc' },
    });
    expect(statuses.find((user) => user.email === 'organizer@chetverochka.test')).toMatchObject({
      role: 'ORGANIZER',
      status: 'ACTIVE',
    });
    expect(statuses.find((user) => user.email === 'pending@chetverochka.test')).toMatchObject({
      role: 'COURIER',
      status: 'PENDING',
    });
  });
});
