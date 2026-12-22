import { Prisma, type DecisionKind, type Role } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { validationError } from '../../common/validation.js';
import {
  computeBudgetImpact,
  computeOrderTotal,
  computeSubtotal,
  roundHalfUpMoney,
  sumMoney,
  type BudgetImpact,
} from './offers.calc.js';

export interface EstimateSnapshotLine {
  itemId: string;
  offerId: string;
  name: string;
  details: string | null;
  unitCode: string;
  quantity: string;
  price: string;
  subtotal: string;
}

export interface EstimateSnapshotGroup {
  supplierId: string;
  supplierName: string;
  pickup: string;
  delivery: string;
  supplyAt: string | null;
  terms: string | null;
  lines: EstimateSnapshotLine[];
  total: string;
}

export interface EstimateSnapshot {
  requestId: string;
  round: number;
  deadline: string;
  budgetLimit: string;
  groups: EstimateSnapshotGroup[];
  total: string;
}

export interface SnapshotRequestInfo {
  id: string;
  round: number;
  deadline: Date;
  budgetLimit: Prisma.Decimal;
}

export interface SnapshotBuildResult {
  snapshot: EstimateSnapshot;
  missingItemIds: string[];
}

export function accessibleRequestWhere(
  actorId: string,
  actorRole: Role,
): Prisma.PurchaseRequestWhereInput {
  if (actorRole === 'ORGANIZER') {
    return { event: { organizerId: actorId, deletedAt: null } };
  }
  if (actorRole === 'PURCHASER') {
    return { purchaserId: actorId, event: { deletedAt: null } };
  }
  throw new ApiError(403, 'FORBIDDEN');
}

function isSupplierActive(user: { status: string; deletedAt: Date | null; role: string }): boolean {
  return user.status === 'ACTIVE' && user.deletedAt === null && user.role === 'SUPPLIER';
}

function compareText(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export async function buildSnapshot(
  db: Prisma.TransactionClient,
  request: SnapshotRequestInfo,
  offerIds: readonly string[],
  options: { requireComplete: boolean },
): Promise<SnapshotBuildResult> {
  const items = await db.item.findMany({
    where: { requestId: request.id, deletedAt: null },
    select: {
      id: true,
      name: true,
      details: true,
      quantity: true,
      unit: { select: { code: true } },
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
  if (items.length === 0) {
    throw new ApiError(409, 'INVALID_STATE', 'В заявке нет позиций');
  }
  const itemById = new Map(items.map((item) => [item.id, item]));

  const uniqueOfferIds = [...new Set(offerIds)];
  const offerRows =
    uniqueOfferIds.length === 0
      ? []
      : await db.offer.findMany({
          where: { id: { in: uniqueOfferIds } },
          select: {
            id: true,
            itemId: true,
            price: true,
            invitation: {
              select: {
                id: true,
                requestId: true,
                round: true,
                status: true,
                supplierId: true,
                delivery: true,
                supplyAt: true,
                terms: true,
                supplier: {
                  select: {
                    id: true,
                    name: true,
                    pickupAddress: true,
                    user: { select: { status: true, deletedAt: true, role: true } },
                  },
                },
              },
            },
          },
        });
  const foundById = new Map(offerRows.map((row) => [row.id, row]));

  const invalid: string[] = [];
  const usable: typeof offerRows = [];
  for (const offerId of uniqueOfferIds) {
    const row = foundById.get(offerId);
    if (
      row?.invitation.requestId !== request.id ||
      row.invitation.round !== request.round ||
      row.invitation.status !== 'ANSWERED' ||
      !itemById.has(row.itemId) ||
      !isSupplierActive(row.invitation.supplier.user)
    ) {
      invalid.push(offerId);
      continue;
    }
    usable.push(row);
  }
  if (invalid.length > 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
      details: {
        fields: [
          {
            field: 'offerIds',
            reason: 'Предложение недоступно для выбора в текущем раунде',
            invalid,
          },
        ],
      },
    });
  }

  const selectedByItem = new Map<string, (typeof offerRows)[number]>();
  for (const row of usable) {
    if (selectedByItem.has(row.itemId)) {
      throw validationError('offerIds', 'На каждую позицию можно выбрать только одно предложение');
    }
    selectedByItem.set(row.itemId, row);
  }

  const missingItemIds = items
    .filter((item) => !selectedByItem.has(item.id))
    .map((item) => item.id);
  if (options.requireComplete && missingItemIds.length > 0) {
    throw new ApiError(422, 'INCOMPLETE_OFFERS', undefined, {
      details: { missingItemIds, missingCount: missingItemIds.length },
    });
  }

  interface GroupAccumulator {
    invitationId: string;
    supplierId: string;
    supplierName: string;
    pickup: string;
    delivery: Prisma.Decimal;
    supplyAt: Date | null;
    terms: string | null;
    lines: EstimateSnapshotLine[];
    subtotals: Prisma.Decimal[];
  }
  const groupsByInvitation = new Map<string, GroupAccumulator>();
  for (const row of usable) {
    const item = itemById.get(row.itemId);
    if (item === undefined) {
      continue;
    }
    const invitation = row.invitation;
    let group = groupsByInvitation.get(invitation.id);
    if (group === undefined) {
      group = {
        invitationId: invitation.id,
        supplierId: invitation.supplierId,
        supplierName: invitation.supplier.name,
        pickup: invitation.supplier.pickupAddress,
        delivery: invitation.delivery,
        supplyAt: invitation.supplyAt,
        terms: invitation.terms,
        lines: [],
        subtotals: [],
      };
      groupsByInvitation.set(invitation.id, group);
    }
    const subtotal = computeSubtotal(item.quantity, row.price);
    group.subtotals.push(subtotal);
    group.lines.push({
      itemId: item.id,
      offerId: row.id,
      name: item.name,
      details: item.details,
      unitCode: item.unit.code,
      quantity: item.quantity.toFixed(3),
      price: row.price.toFixed(2),
      subtotal: subtotal.toFixed(2),
    });
  }

  const groups: EstimateSnapshotGroup[] = [...groupsByInvitation.values()]
    .map((group) => {
      const lines = [...group.lines].sort(
        (a, b) => compareText(a.name, b.name) || compareText(a.itemId, b.itemId),
      );
      const total = computeOrderTotal(group.subtotals, group.delivery);
      return {
        supplierId: group.supplierId,
        supplierName: group.supplierName,
        pickup: group.pickup,
        delivery: group.delivery.toFixed(2),
        supplyAt: group.supplyAt === null ? null : group.supplyAt.toISOString(),
        terms: group.terms,
        lines,
        total: total.toFixed(2),
      };
    })
    .sort(
      (a, b) =>
        compareText(a.supplierName, b.supplierName) || compareText(a.supplierId, b.supplierId),
    );

  const total = roundHalfUpMoney(sumMoney(groups.map((group) => new Prisma.Decimal(group.total))));

  return {
    snapshot: {
      requestId: request.id,
      round: request.round,
      deadline: request.deadline.toISOString(),
      budgetLimit: request.budgetLimit.toFixed(2),
      groups,
      total: total.toFixed(2),
    },
    missingItemIds,
  };
}

export interface ComparisonOfferView {
  offerId: string;
  supplierId: string;
  name: string;
  price: string;
  subtotal: string;
  delivery: string;
  supplyAt: Date | null;
  terms: string | null;
  isMin: boolean;
}

export interface ComparisonItemView {
  itemId: string;
  name: string;
  details: string | null;
  unitCode: string;
  quantity: string;
  minPrice: string | null;
  offers: ComparisonOfferView[];
}

export interface ComparisonView {
  requestId: string;
  version: number;
  round: number;
  deadline: Date;
  budgetLimit: string;
  items: ComparisonItemView[];
}

export async function loadComparison(
  db: Prisma.TransactionClient,
  request: SnapshotRequestInfo & { version: number },
): Promise<ComparisonView> {
  const [items, invitations] = await Promise.all([
    db.item.findMany({
      where: { requestId: request.id, deletedAt: null },
      select: {
        id: true,
        name: true,
        details: true,
        quantity: true,
        unit: { select: { code: true } },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    }),
    db.invitation.findMany({
      where: {
        requestId: request.id,
        round: request.round,
        status: 'ANSWERED',
        supplier: {
          user: { status: 'ACTIVE', deletedAt: null, role: 'SUPPLIER' },
        },
      },
      select: {
        id: true,
        supplierId: true,
        delivery: true,
        supplyAt: true,
        terms: true,
        supplier: { select: { id: true, name: true } },
        offers: { select: { id: true, itemId: true, price: true } },
      },
      orderBy: [{ supplierId: 'asc' }, { id: 'asc' }],
    }),
  ]);

  interface Variant {
    offerId: string;
    supplierId: string;
    name: string;
    price: Prisma.Decimal;
    subtotal: Prisma.Decimal;
    delivery: string;
    supplyAt: Date | null;
    terms: string | null;
  }
  const variantsByItem = new Map<string, Variant[]>();
  const activeItemIds = new Set(items.map((item) => item.id));
  for (const invitation of invitations) {
    for (const offer of invitation.offers) {
      const item = items.find((candidate) => candidate.id === offer.itemId);
      if (item === undefined || !activeItemIds.has(offer.itemId)) {
        continue;
      }
      const list = variantsByItem.get(offer.itemId) ?? [];
      list.push({
        offerId: offer.id,
        supplierId: invitation.supplierId,
        name: invitation.supplier.name,
        price: offer.price,
        subtotal: computeSubtotal(item.quantity, offer.price),
        delivery: invitation.delivery.toFixed(2),
        supplyAt: invitation.supplyAt,
        terms: invitation.terms,
      });
      variantsByItem.set(offer.itemId, list);
    }
  }

  return {
    requestId: request.id,
    version: request.version,
    round: request.round,
    deadline: request.deadline,
    budgetLimit: request.budgetLimit.toFixed(2),
    items: items.map((item) => {
      const variants = (variantsByItem.get(item.id) ?? []).sort(
        (a, b) =>
          a.price.comparedTo(b.price) ||
          compareText(a.name, b.name) ||
          compareText(a.supplierId, b.supplierId) ||
          compareText(a.offerId, b.offerId),
      );
      const minPrice = variants[0]?.price;
      return {
        itemId: item.id,
        name: item.name,
        details: item.details,
        unitCode: item.unit.code,
        quantity: item.quantity.toFixed(3),
        minPrice: minPrice === undefined ? null : minPrice.toFixed(2),
        offers: variants.map((variant) => ({
          offerId: variant.offerId,
          supplierId: variant.supplierId,
          name: variant.name,
          price: variant.price.toFixed(2),
          subtotal: variant.subtotal.toFixed(2),
          delivery: variant.delivery,
          supplyAt: variant.supplyAt,
          terms: variant.terms,
          isMin: minPrice !== undefined && variant.price.eq(minPrice),
        })),
      };
    }),
  };
}

export interface EstimateResult extends BudgetImpact {
  snapshot: EstimateSnapshot;
  total: string;
  requestLimit: string;
  requestRemaining: string;
  requestExceeded: boolean;
  eventLimit: string;
  eventCommitted: string;
  eventRequired: string;
  eventRemaining: string;
  remaining: string;
  eventExceeded: boolean;
  complete: boolean;
  missingItemIds: string[];
}

export async function calculateEstimate(
  db: Prisma.TransactionClient,
  request: SnapshotRequestInfo & {
    eventId: string;
    event: { budget: Prisma.Decimal };
  },
  offerIds: readonly string[],
): Promise<EstimateResult> {
  const { snapshot, missingItemIds } = await buildSnapshot(db, request, offerIds, {
    requireComplete: false,
  });
  const committed = await db.purchaseRequest.aggregate({
    where: {
      eventId: request.eventId,
      id: { not: request.id },
      deletedAt: null,
      status: { not: 'CANCELLED' },
    },
    _sum: { committed: true },
  });
  const otherCommitted = committed._sum.committed ?? new Prisma.Decimal(0);
  const impact = computeBudgetImpact({
    total: new Prisma.Decimal(snapshot.total),
    requestBudgetLimit: request.budgetLimit,
    eventBudget: request.event.budget,
    otherCommitted,
  });
  return {
    snapshot,
    total: snapshot.total,
    requestLimit: request.budgetLimit.toFixed(2),
    requestRemaining: impact.requestRemaining,
    requestExceeded: impact.requestExceeded,
    eventLimit: request.event.budget.toFixed(2),
    eventCommitted: otherCommitted.toFixed(2),
    eventRequired: impact.eventRequired,
    eventRemaining: impact.eventRemaining,
    remaining: impact.eventRemaining,
    eventExceeded: impact.eventExceeded,
    complete: missingItemIds.length === 0,
    missingItemIds,
  };
}

export const REVISION_SELECT = {
  id: true,
  requestId: true,
  number: true,
  authorId: true,
  snapshot: true,
  total: true,
  createdAt: true,
  decisions: {
    select: { kind: true, actorId: true, reason: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.RevisionSelect;

export type RevisionRow = Prisma.RevisionGetPayload<{ select: typeof REVISION_SELECT }>;

export interface RevisionDecisionView {
  kind: DecisionKind;
  actorId: string;
  reason: string | null;
  createdAt: Date;
}

export interface RevisionView {
  id: string;
  requestId: string;
  number: number;
  snapshot: EstimateSnapshot;
  total: string;
  authorId: string;
  createdAt: Date;
  decisions: RevisionDecisionView[];
}

export function toRevisionView(row: RevisionRow): RevisionView {
  return {
    id: row.id,
    requestId: row.requestId,
    number: row.number,
    snapshot: row.snapshot as unknown as EstimateSnapshot,
    total: row.total.toFixed(2),
    authorId: row.authorId,
    createdAt: row.createdAt,
    decisions: row.decisions.map((decision) => ({
      kind: decision.kind,
      actorId: decision.actorId,
      reason: decision.reason,
      createdAt: decision.createdAt,
    })),
  };
}
