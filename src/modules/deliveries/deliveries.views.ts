import type { ParcelStatus, Prisma } from '../../generated/prisma/client.js';

export const PARCEL_SELECT = {
  id: true,
  orderId: true,
  number: true,
  status: true,
  version: true,
  pickedAt: true,
  deliveredAt: true,
  acceptedAt: true,
  lines: {
    select: {
      orderLineId: true,
      quantity: true,
      orderLine: { select: { name: true, unitCode: true } },
    },
    orderBy: { orderLineId: 'asc' },
  },
} satisfies Prisma.ParcelSelect;

export type ParcelRow = Prisma.ParcelGetPayload<{ select: typeof PARCEL_SELECT }>;

export interface ParcelLineView {
  orderLineId: string;
  name: string;
  unitCode: string;
  quantity: string;
}

export interface ParcelView {
  id: string;
  orderId: string;
  number: number;
  status: ParcelStatus;
  version: number;
  pickedAt: Date | null;
  deliveredAt: Date | null;
  acceptedAt: Date | null;
  lines: ParcelLineView[];
}

export function toParcelView(row: ParcelRow): ParcelView {
  return {
    id: row.id,
    orderId: row.orderId,
    number: row.number,
    status: row.status,
    version: row.version,
    pickedAt: row.pickedAt,
    deliveredAt: row.deliveredAt,
    acceptedAt: row.acceptedAt,
    lines: row.lines.map((line) => ({
      orderLineId: line.orderLineId,
      name: line.orderLine.name,
      unitCode: line.orderLine.unitCode,
      quantity: line.quantity.toFixed(3),
    })),
  };
}

export function parcelAccessWhere(
  actorId: string,
  actorRole: 'ORGANIZER' | 'PURCHASER' | 'SUPPLIER' | 'COURIER',
): Prisma.PurchaseOrderWhereInput {
  const base: Prisma.PurchaseOrderWhereInput = {
    revision: { request: { deletedAt: null, event: { deletedAt: null } } },
  };
  if (actorRole === 'ORGANIZER') {
    return {
      ...base,
      revision: {
        request: {
          deletedAt: null,
          event: { organizerId: actorId, deletedAt: null },
        },
      },
    };
  }
  if (actorRole === 'PURCHASER') {
    return {
      ...base,
      revision: {
        request: {
          purchaserId: actorId,
          deletedAt: null,
          event: { deletedAt: null },
        },
      },
    };
  }
  if (actorRole === 'SUPPLIER') {
    return { ...base, supplier: { userId: actorId } };
  }
  return { ...base, courierId: actorId };
}
