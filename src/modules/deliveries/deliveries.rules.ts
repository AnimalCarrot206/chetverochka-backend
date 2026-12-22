import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';

export interface OrderedLineQuantity {
  id: string;
  quantity: Prisma.Decimal;
}

export interface AllocationLineInput {
  orderLineId: string;
  quantity: string;
}

export interface AllocationParcelInput {
  lines: readonly AllocationLineInput[];
}

export interface NormalizedAllocationParcel {
  lines: { orderLineId: string; quantity: Prisma.Decimal }[];
}

const QUANTITY_PATTERN = /^\d{1,9}(\.\d{1,3})?$/;

function allocationError(message: string, details: Record<string, unknown> = {}): ApiError {
  return new ApiError(422, 'ALLOCATION_MISMATCH', message, { details });
}

/**
 * Проверяет разбивку строк заказа по посылкам (BR-08 / T17).
 * Сумма quantity по каждой строке заказа должна точно совпадать с заказанным количеством.
 */
export function validateParcelAllocation(
  orderedLines: readonly OrderedLineQuantity[],
  parcels: readonly AllocationParcelInput[],
): NormalizedAllocationParcel[] {
  if (parcels.length === 0) {
    throw allocationError('Нужна хотя бы одна посылка');
  }
  const lineById = new Map(orderedLines.map((line) => [line.id, line.quantity]));
  const totals = new Map<string, Prisma.Decimal>(
    orderedLines.map((line) => [line.id, new Prisma.Decimal(0)]),
  );
  const normalized: NormalizedAllocationParcel[] = [];

  parcels.forEach((parcel, parcelIndex) => {
    if (parcel.lines.length === 0) {
      throw allocationError('Посылка не может быть пустой', {
        parcelIndex,
        reason: 'EMPTY_PARCEL',
      });
    }
    const seen = new Set<string>();
    const lines: { orderLineId: string; quantity: Prisma.Decimal }[] = [];
    for (const line of parcel.lines) {
      if (!lineById.has(line.orderLineId)) {
        throw allocationError('Строка не относится к этому заказу', {
          parcelIndex,
          orderLineId: line.orderLineId,
          reason: 'FOREIGN_LINE',
        });
      }
      if (seen.has(line.orderLineId)) {
        throw allocationError('Строка повторяется внутри одной посылки', {
          parcelIndex,
          orderLineId: line.orderLineId,
          reason: 'DUPLICATE_LINE',
        });
      }
      seen.add(line.orderLineId);
      if (!QUANTITY_PATTERN.test(line.quantity)) {
        throw allocationError('Некорректное количество в посылке', {
          parcelIndex,
          orderLineId: line.orderLineId,
          reason: 'INVALID_QUANTITY',
        });
      }
      const quantity = new Prisma.Decimal(line.quantity);
      if (quantity.lte(0)) {
        throw allocationError('Количество в посылке должно быть больше нуля', {
          parcelIndex,
          orderLineId: line.orderLineId,
          reason: 'INVALID_QUANTITY',
        });
      }
      const current = totals.get(line.orderLineId);
      if (current !== undefined) {
        totals.set(line.orderLineId, current.plus(quantity));
      }
      lines.push({ orderLineId: line.orderLineId, quantity });
    }
    normalized.push({ lines });
  });

  const mismatches = orderedLines
    .map((line) => {
      const expected = line.quantity;
      const actual = totals.get(line.id) ?? new Prisma.Decimal(0);
      return expected.equals(actual)
        ? null
        : {
            orderLineId: line.id,
            expected: expected.toFixed(3),
            actual: actual.toFixed(3),
          };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  if (mismatches.length > 0) {
    throw allocationError('Сумма количеств по посылкам не совпадает с заказом', {
      lines: mismatches,
    });
  }

  return normalized;
}

export type ParcelStatusLike = 'PREPARED' | 'PICKED_UP' | 'DELIVERED' | 'ISSUE' | 'ACCEPTED';

/** Пересчёт статуса заказа по посылкам (раздел 10). */
export function computeOrderStatusFromParcels(
  statuses: readonly ParcelStatusLike[],
): 'READY' | 'IN_DELIVERY' | 'DELIVERED' | 'ACCEPTED' {
  if (statuses.length > 0 && statuses.every((status) => status === 'ACCEPTED')) {
    return 'ACCEPTED';
  }
  if (
    statuses.length > 0 &&
    statuses.every(
      (status) => status === 'DELIVERED' || status === 'ISSUE' || status === 'ACCEPTED',
    )
  ) {
    return 'DELIVERED';
  }
  if (
    statuses.some(
      (status) =>
        status === 'PICKED_UP' ||
        status === 'DELIVERED' ||
        status === 'ISSUE' ||
        status === 'ACCEPTED',
    )
  ) {
    return 'IN_DELIVERY';
  }
  return 'READY';
}

/** Пересчёт статуса заявки по заказам и посылкам (раздел 10). */
export function computeRequestStatusFromOrders(
  orders: readonly { statuses: readonly ParcelStatusLike[] }[],
): 'ORDERED' | 'IN_DELIVERY' | 'PARTIAL' | 'COMPLETED' {
  const allParcels = orders.flatMap((order) => order.statuses);
  if (
    orders.length > 0 &&
    orders.every(
      (order) => order.statuses.length > 0 && order.statuses.every((s) => s === 'ACCEPTED'),
    )
  ) {
    return 'COMPLETED';
  }
  if (allParcels.some((status) => status === 'ACCEPTED')) {
    return 'PARTIAL';
  }
  if (allParcels.some((status) => status !== 'PREPARED')) {
    return 'IN_DELIVERY';
  }
  return 'ORDERED';
}

export interface RouteStopSource {
  orderId: string;
  deadline: Date;
  serial: number;
  pickup: string;
  destination: string;
  parcels: readonly { id: string; status: ParcelStatusLike }[];
}

export interface RouteStopView {
  orderId: string;
  parcelIds: string[];
  kind: 'PICKUP' | 'DELIVERY';
  address: string;
  deadline: Date;
}

/** Маршрут: срок, номер заказа, затем забор перед доставкой (BR-08). */
export function buildRouteStops(orders: readonly RouteStopSource[]): RouteStopView[] {
  const entries: {
    stop: RouteStopView;
    serial: number;
    tiebreaker: string;
    kindOrder: number;
  }[] = [];
  for (const order of orders) {
    const toPickup = order.parcels
      .filter((parcel) => parcel.status === 'PREPARED')
      .map((parcel) => parcel.id);
    if (toPickup.length > 0) {
      entries.push({
        stop: {
          orderId: order.orderId,
          parcelIds: toPickup,
          kind: 'PICKUP',
          address: order.pickup,
          deadline: order.deadline,
        },
        serial: order.serial,
        tiebreaker: order.orderId,
        kindOrder: 0,
      });
    }
    const toDeliver = order.parcels
      .filter((parcel) => parcel.status === 'PREPARED' || parcel.status === 'PICKED_UP')
      .map((parcel) => parcel.id);
    if (toDeliver.length > 0) {
      entries.push({
        stop: {
          orderId: order.orderId,
          parcelIds: toDeliver,
          kind: 'DELIVERY',
          address: order.destination,
          deadline: order.deadline,
        },
        serial: order.serial,
        tiebreaker: order.orderId,
        kindOrder: 1,
      });
    }
  }
  entries.sort((a, b) => {
    const byDeadline = a.stop.deadline.getTime() - b.stop.deadline.getTime();
    if (byDeadline !== 0) return byDeadline;
    if (a.serial !== b.serial) return a.serial - b.serial;
    if (a.tiebreaker !== b.tiebreaker) return a.tiebreaker.localeCompare(b.tiebreaker);
    return a.kindOrder - b.kindOrder;
  });
  return entries.map((entry) => entry.stop);
}
