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

  it('is idempotent on repeated runs and seeds full demo set', async () => {
    const seedEnv = {
      ...process.env,
      DATABASE_URL: process.env.TEST_DATABASE_URL,
      DEMO_SEED: 'true',
      DEMO_PASSWORD: 'DemoPassword-2026!',
    };
    const runSeed = (): void => {
      execSync('pnpm exec tsx prisma/seed.ts', {
        cwd: process.cwd(),
        env: seedEnv,
        stdio: 'pipe',
      });
    };
    runSeed();

    const snapshotCounts = async (): Promise<Record<string, number>> => ({
      users: await prisma.user.count(),
      suppliers: await prisma.supplier.count(),
      categories: await prisma.category.count(),
      units: await prisma.unit.count(),
      products: await prisma.product.count(),
      events: await prisma.event.count(),
      requests: await prisma.purchaseRequest.count(),
      items: await prisma.item.count(),
      invitations: await prisma.invitation.count(),
      offers: await prisma.offer.count(),
      revisions: await prisma.revision.count(),
      decisions: await prisma.decision.count(),
      orders: await prisma.purchaseOrder.count(),
      orderLines: await prisma.orderLine.count(),
      payments: await prisma.payment.count(),
      parcels: await prisma.parcel.count(),
      parcelLines: await prisma.parcelLine.count(),
      comments: await prisma.comment.count(),
      audit: await prisma.auditLog.count(),
    });

    const firstCounts = await snapshotCounts();
    const organizerBefore = await prisma.user.findUniqueOrThrow({
      where: { email: 'organizer@chetverochka.test' },
      select: { passwordHash: true },
    });
    const decisionBefore = await prisma.decision.findFirstOrThrow({
      where: { kind: 'APPROVE' },
      orderBy: { id: 'asc' },
      select: { id: true, createdAt: true },
    });

    runSeed();

    expect(await snapshotCounts()).toEqual(firstCounts);
    expect(firstCounts).toMatchObject({
      users: 10,
      suppliers: 2,
      categories: 3,
      units: 3,
      products: 6,
      events: 2,
      requests: 6,
      items: 14,
      invitations: 7,
      offers: 9,
      revisions: 4,
      decisions: 3,
      orders: 3,
      orderLines: 6,
      payments: 2,
      parcels: 3,
      parcelLines: 6,
      comments: 1,
    });

    expect(await prisma.auditLog.count({ where: { action: 'SEED_V1' } })).toBe(1);
    expect(firstCounts.audit).toBeGreaterThan(10);

    const organizerAfter = await prisma.user.findUniqueOrThrow({
      where: { email: 'organizer@chetverochka.test' },
      select: { passwordHash: true },
    });
    expect(organizerAfter.passwordHash).toBe(organizerBefore.passwordHash);

    const decisionAfter = await prisma.decision.findFirstOrThrow({
      where: { kind: 'APPROVE' },
      orderBy: { id: 'asc' },
      select: { id: true, createdAt: true },
    });
    expect(decisionAfter).toEqual(decisionBefore);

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

    const requestStatuses = await prisma.purchaseRequest.findMany({
      select: { title: true, status: true },
      orderBy: { createdAt: 'asc' },
    });
    expect(new Set(requestStatuses.map((request) => request.status))).toEqual(
      new Set(['DRAFT', 'NEW', 'REVIEW', 'ORDERED', 'COMPLETED']),
    );

    const reviewRequest = await prisma.purchaseRequest.findFirstOrThrow({
      where: { status: 'REVIEW' },
      select: {
        budgetLimit: true,
        revisionNo: true,
        revisions: {
          where: { number: 1 },
          select: { total: true, snapshot: true },
          take: 1,
        },
      },
    });
    const reviewRevision = reviewRequest.revisions[0];
    expect(reviewRequest.revisionNo).toBe(1);
    expect(reviewRequest.budgetLimit.toFixed(2)).toBe('1000.00');
    expect(reviewRevision?.total.toFixed(2)).toBe('936.50');
    expect((reviewRevision?.snapshot as { total?: string }).total).toBe('936.50');

    const awaitingOrder = await prisma.purchaseOrder.findFirstOrThrow({
      where: { status: 'AWAITING_PAYMENT' },
      select: { courierId: true, payment: { select: { id: true } }, total: true },
    });
    expect(awaitingOrder.courierId).toBeNull();
    expect(awaitingOrder.payment).toBeNull();
    expect(awaitingOrder.total.toFixed(2)).toBe('1300.00');

    const readyOrder = await prisma.purchaseOrder.findFirstOrThrow({
      where: { status: 'READY' },
      select: {
        courierId: true,
        parcels: { select: { status: true } },
        payment: { select: { amount: true } },
      },
    });
    expect(readyOrder.courierId).toBeNull();
    expect(readyOrder.parcels).toHaveLength(2);
    expect(readyOrder.parcels.every((parcel) => parcel.status === 'PREPARED')).toBe(true);
    expect(readyOrder.payment?.amount.toFixed(2)).toBe('1080.00');

    const completedOrder = await prisma.purchaseOrder.findFirstOrThrow({
      where: { status: 'ACCEPTED' },
      select: {
        courierId: true,
        parcels: { select: { status: true, acceptedById: true } },
        payment: { select: { amount: true } },
        revision: { select: { request: { select: { status: true } } } },
      },
    });
    expect(completedOrder.courierId).not.toBeNull();
    expect(completedOrder.parcels).toHaveLength(1);
    expect(completedOrder.parcels[0]).toMatchObject({ status: 'ACCEPTED' });
    expect(completedOrder.parcels[0]?.acceptedById).not.toBeNull();
    expect(completedOrder.payment?.amount.toFixed(2)).toBe('2200.00');
    expect(completedOrder.revision.request.status).toBe('COMPLETED');
  });
});
