import type { DocumentKind, Document, Prisma, Role } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';

export interface DocumentView {
  id: string;
  requestId: string;
  orderId: string | null;
  authorId: string;
  name: string;
  kind: DocumentKind;
  mime: string;
  size: number;
  createdAt: Date;
}

export const DOCUMENT_SELECT = {
  id: true,
  requestId: true,
  orderId: true,
  authorId: true,
  name: true,
  kind: true,
  mime: true,
  size: true,
  createdAt: true,
} satisfies Prisma.DocumentSelect;

export function toDocumentView(row: Pick<Document, keyof DocumentView>): DocumentView {
  return {
    id: row.id,
    requestId: row.requestId,
    orderId: row.orderId,
    authorId: row.authorId,
    name: row.name,
    kind: row.kind,
    mime: row.mime,
    size: row.size,
    createdAt: row.createdAt,
  };
}

export interface DocumentRequestContext {
  id: string;
  status: string;
  purchaserId: string | null;
  organizerId: string;
}

export async function loadDocumentRequestContext(
  db: Prisma.TransactionClient,
  requestId: string,
): Promise<DocumentRequestContext> {
  if (!isUuid(requestId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const row = await db.purchaseRequest.findFirst({
    where: { id: requestId, deletedAt: null, event: { deletedAt: null } },
    select: {
      id: true,
      status: true,
      purchaserId: true,
      event: { select: { organizerId: true } },
    },
  });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return {
    id: row.id,
    status: row.status,
    purchaserId: row.purchaserId,
    organizerId: row.event.organizerId,
  };
}

export function canAccessRequestDocuments(
  context: DocumentRequestContext,
  actorId: string,
  actorRole: Role,
): boolean {
  if (actorRole === 'ORGANIZER') {
    return context.organizerId === actorId;
  }
  if (actorRole === 'PURCHASER') {
    return context.purchaserId === actorId;
  }
  return false;
}

export async function assertOrderBelongsToRequest(
  db: Prisma.TransactionClient,
  orderId: string,
  requestId: string,
): Promise<void> {
  if (!isUuid(orderId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const order = await db.purchaseOrder.findFirst({
    where: { id: orderId, revision: { requestId } },
    select: { id: true },
  });
  if (order === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
}

export async function assertSupplierOrder(
  db: Prisma.TransactionClient,
  orderId: string,
  requestId: string,
  actorId: string,
): Promise<void> {
  if (!isUuid(orderId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const order = await db.purchaseOrder.findFirst({
    where: {
      id: orderId,
      revision: { requestId },
      supplier: { userId: actorId },
    },
    select: { id: true },
  });
  if (order === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
}
