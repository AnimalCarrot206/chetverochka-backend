import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';

export function createTestPrisma(): PrismaClient {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error('TEST_DATABASE_URL is required');
  }
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export async function truncateAll(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "AuditLog", "Notification", "Document", "Comment", "Issue", "ParcelLine", "Parcel",
      "Payment", "OrderLine", "PurchaseOrder", "Decision", "Revision", "Offer", "Invitation",
      "Item", "PurchaseRequest", "Product", "Unit", "Category", "Event", "Supplier",
      "ActionToken", "Session", "User"
    RESTART IDENTITY CASCADE
  `);
}
