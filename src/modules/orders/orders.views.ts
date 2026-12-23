import type { OrderStatus, Prisma } from '../../generated/prisma/client.js';
import {
  PARCEL_SELECT,
  toParcelView,
  type ParcelView,
} from '../deliveries/deliveries.views.js';

export const ORDER_SELECT = {
  id: true,
  revisionId: true,
  supplierId: true,
  courierId: true,
  pickup: true,
  destination: true,
  delivery: true,
  total: true,
  status: true,
  version: true,
  createdAt: true,
  payment: { select: { paidAt: true } },
  revision: { select: { requestId: true } },
  lines: {
    select: {
      id: true,
      name: true,
      unitCode: true,
      quantity: true,
      price: true,
      subtotal: true,
    },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  },
  parcels: {
    select: PARCEL_SELECT,
    orderBy: { number: 'asc' },
  },
} satisfies Prisma.PurchaseOrderSelect;

export type OrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof ORDER_SELECT }>;

export interface OrderLineView {
  id: string;
  name: string;
  unitCode: string;
  quantity: string;
  price: string;
  subtotal: string;
}

export interface OrderView {
  id: string;
  revisionId: string;
  requestId: string;
  supplierId: string;
  courierId: string | null;
  pickup: string;
  destination: string;
  delivery: string;
  total: string;
  status: OrderStatus;
  version: number;
  paidAt: Date | null;
  createdAt: Date;
  lines: OrderLineView[];
  parcels: ParcelView[];
}

export interface CourierOrderLineView {
  id: string;
  name: string;
  unitCode: string;
  quantity: string;
}

export interface CourierOrderView {
  id: string;
  revisionId: string;
  requestId: string;
  supplierId: string;
  courierId: string | null;
  pickup: string;
  destination: string;
  status: OrderStatus;
  version: number;
  createdAt: Date;
  lines: CourierOrderLineView[];
}

/** Проекция для курьера: строго без цен, сумм, доставки и коммерческих условий. */
export function toCourierOrderView(row: OrderRow): CourierOrderView {
  return {
    id: row.id,
    revisionId: row.revisionId,
    requestId: row.revision.requestId,
    supplierId: row.supplierId,
    courierId: row.courierId,
    pickup: row.pickup,
    destination: row.destination,
    status: row.status,
    version: row.version,
    createdAt: row.createdAt,
    lines: row.lines.map((line) => ({
      id: line.id,
      name: line.name,
      unitCode: line.unitCode,
      quantity: line.quantity.toFixed(3),
    })),
  };
}

export const QUEUE_ORDER_SELECT = {
  id: true,
  pickup: true,
  destination: true,
  version: true,
  revision: { select: { request: { select: { deadline: true } } } },
  _count: { select: { parcels: true } },
} satisfies Prisma.PurchaseOrderSelect;

export type QueueOrderRow = Prisma.PurchaseOrderGetPayload<{ select: typeof QUEUE_ORDER_SELECT }>;

export interface QueueOrderView {
  id: string;
  pickup: string;
  destination: string;
  deadline: Date;
  parcelCount: number;
  version: number;
}

/** Проекция свободной очереди: без строк заказа, поставщика и коммерческих условий. */
export function toQueueOrderView(row: QueueOrderRow): QueueOrderView {
  return {
    id: row.id,
    pickup: row.pickup,
    destination: row.destination,
    deadline: row.revision.request.deadline,
    parcelCount: row._count.parcels,
    version: row.version,
  };
}

export function toOrderView(row: OrderRow): OrderView {
  return {
    id: row.id,
    revisionId: row.revisionId,
    requestId: row.revision.requestId,
    supplierId: row.supplierId,
    courierId: row.courierId,
    pickup: row.pickup,
    destination: row.destination,
    delivery: row.delivery.toFixed(2),
    total: row.total.toFixed(2),
    status: row.status,
    version: row.version,
    paidAt: row.payment?.paidAt ?? null,
    createdAt: row.createdAt,
    lines: row.lines.map((line) => ({
      id: line.id,
      name: line.name,
      unitCode: line.unitCode,
      quantity: line.quantity.toFixed(3),
      price: line.price.toFixed(2),
      subtotal: line.subtotal.toFixed(2),
    })),
    parcels: row.parcels.map(toParcelView),
  };
}
