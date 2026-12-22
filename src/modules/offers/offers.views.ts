import type { InvitationStatus, Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { lockRequest, type LockedRequest } from '../requests/requests.views.js';

export const INVITATION_SELECT = {
  id: true,
  requestId: true,
  supplierId: true,
  round: true,
  status: true,
  delivery: true,
  terms: true,
  expiresAt: true,
  supplyAt: true,
  createdAt: true,
  version: true,
  request: { select: { title: true, deadline: true } },
  offers: { select: { id: true, itemId: true, price: true }, orderBy: { itemId: 'asc' } },
} satisfies Prisma.InvitationSelect;

export type InvitationRow = Prisma.InvitationGetPayload<{ select: typeof INVITATION_SELECT }>;
export type OffersDb = Prisma.TransactionClient;

const INVITATION_ITEM_SELECT = {
  id: true,
  requestId: true,
  productId: true,
  name: true,
  categoryId: true,
  unitId: true,
  details: true,
  quantity: true,
} satisfies Prisma.ItemSelect;

type InvitationItemRow = Prisma.ItemGetPayload<{ select: typeof INVITATION_ITEM_SELECT }>;

export interface InvitationItemView {
  id: string;
  productId: string | null;
  name: string;
  categoryId: string;
  unitId: string;
  details: string | null;
  quantity: string;
}

export interface OfferView {
  id: string;
  itemId: string;
  price: string;
}

export interface InvitationView {
  id: string;
  requestId: string;
  supplierId: string;
  round: number;
  expiresAt: Date;
  status: InvitationStatus;
  version: number;
  items: InvitationItemView[];
  offers: OfferView[];
  supplyAt: Date | null;
  delivery: string;
  terms: string | null;
  requestTitle: string;
  requestDeadline: Date;
  createdAt: Date;
}

export function toInvitationItemView(row: InvitationItemRow): InvitationItemView {
  return {
    id: row.id,
    productId: row.productId,
    name: row.name,
    categoryId: row.categoryId,
    unitId: row.unitId,
    details: row.details,
    quantity: row.quantity.toFixed(3),
  };
}

export function toInvitationView(
  row: InvitationRow,
  items: readonly InvitationItemRow[],
): InvitationView {
  return {
    id: row.id,
    requestId: row.requestId,
    supplierId: row.supplierId,
    round: row.round,
    expiresAt: row.expiresAt,
    status: row.status,
    version: row.version,
    items: items.map(toInvitationItemView),
    offers: row.offers.map((offer) => ({
      id: offer.id,
      itemId: offer.itemId,
      price: offer.price.toFixed(2),
    })),
    supplyAt: row.supplyAt,
    delivery: row.delivery.toFixed(2),
    terms: row.terms,
    requestTitle: row.request.title,
    requestDeadline: row.request.deadline,
    createdAt: row.createdAt,
  };
}

/**
 * Строит проекцию приглашения строго без бюджета заявки, данных других поставщиков
 * и предложений конкурентов: позиции берутся из заявки, offers — только этой строки Invitation.
 */
export async function buildInvitationViews(
  db: OffersDb,
  rows: readonly InvitationRow[],
): Promise<InvitationView[]> {
  if (rows.length === 0) {
    return [];
  }
  const requestIds = [...new Set(rows.map((row) => row.requestId))];
  const items = await db.item.findMany({
    where: { requestId: { in: requestIds }, deletedAt: null },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: INVITATION_ITEM_SELECT,
  });
  const itemsByRequest = new Map<string, InvitationItemRow[]>();
  for (const item of items) {
    const list = itemsByRequest.get(item.requestId) ?? [];
    list.push(item);
    itemsByRequest.set(item.requestId, list);
  }
  return rows.map((row) => toInvitationView(row, itemsByRequest.get(row.requestId) ?? []));
}

export async function loadInvitationView(
  db: OffersDb,
  invitationId: string,
): Promise<InvitationView> {
  const row = await db.invitation.findUnique({
    where: { id: invitationId },
    select: INVITATION_SELECT,
  });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const [view] = await buildInvitationViews(db, [row]);
  if (view === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return view;
}

export interface LockedInvitation {
  id: string;
  status: InvitationStatus;
  version: number;
  expiresAt: Date;
  round: number;
  delivery: Prisma.Decimal;
  supplyAt: Date | null;
  terms: string | null;
  requestId: string;
  supplierId: string;
}

export async function lockInvitation(
  tx: Prisma.TransactionClient,
  invitationId: string,
): Promise<LockedInvitation | undefined> {
  if (!isUuid(invitationId)) {
    return undefined;
  }
  const rows = await tx.$queryRaw<LockedInvitation[]>`
    SELECT i.id, i.status, i.version, i."expiresAt", i.round, i.delivery,
      i."supplyAt", i.terms, i."requestId", i."supplierId"
    FROM "Invitation" i
    WHERE i.id = ${invitationId}::uuid
    FOR UPDATE
  `;
  return rows[0];
}

export interface SupplierInvitationRef {
  id: string;
  requestId: string;
  supplierId: string;
}

export async function loadSupplierInvitationRef(
  db: OffersDb,
  invitationId: string,
  supplierId: string,
): Promise<SupplierInvitationRef> {
  if (!isUuid(invitationId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const row = await db.invitation.findFirst({
    where: { id: invitationId, supplierId },
    select: { id: true, requestId: true, supplierId: true },
  });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return row;
}

export async function lockSupplierInvitation(
  tx: Prisma.TransactionClient,
  invitationId: string,
  supplierId: string,
): Promise<{ invitation: LockedInvitation; request: LockedRequest }> {
  const reference = await loadSupplierInvitationRef(tx, invitationId, supplierId);
  const request = await lockRequest(tx, reference.requestId);
  if (request === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const invitation = await lockInvitation(tx, reference.id);
  if (invitation?.supplierId !== supplierId) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return { invitation, request };
}

export async function findSupplierIdByUser(db: OffersDb, userId: string): Promise<string> {
  const supplier = await db.supplier.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (supplier === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return supplier.id;
}
