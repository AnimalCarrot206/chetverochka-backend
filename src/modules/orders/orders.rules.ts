import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { computeOrderTotal, computeSubtotal, roundHalfUpMoney } from '../offers/offers.calc.js';

export interface PlannedOrderLine {
  offerId: string;
  name: string;
  unitCode: string;
  quantity: Prisma.Decimal;
  price: Prisma.Decimal;
  subtotal: Prisma.Decimal;
}

export interface PlannedOrder {
  supplierId: string;
  supplierName: string;
  pickup: string;
  delivery: Prisma.Decimal;
  total: Prisma.Decimal;
  lines: PlannedOrderLine[];
}

function brokenSnapshot(): ApiError {
  return new ApiError(409, 'INVALID_STATE', 'Снимок сметы повреждён');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== 'string') {
    throw brokenSnapshot();
  }
  return value;
}

function readDecimal(value: string): Prisma.Decimal {
  let parsed: Prisma.Decimal;
  try {
    parsed = new Prisma.Decimal(value);
  } catch {
    throw brokenSnapshot();
  }
  if (!parsed.isFinite()) {
    throw brokenSnapshot();
  }
  return parsed;
}

/**
 * Превращает снимок утверждённой сметы в план заказов: по одному заказу на поставщика.
 * Проверяет целостность строк, доставку и итог снимка до записи в БД.
 */
export function planOrdersFromSnapshot(
  snapshot: unknown,
  expectedTotal: Prisma.Decimal | string,
): PlannedOrder[] {
  if (!isRecord(snapshot) || !Array.isArray(snapshot.groups) || snapshot.groups.length === 0) {
    throw brokenSnapshot();
  }
  const expected = roundHalfUpMoney(new Prisma.Decimal(expectedTotal));
  if (snapshot.total !== undefined) {
    const snapshotTotal = readDecimal(readString(snapshot, 'total'));
    if (!roundHalfUpMoney(snapshotTotal).eq(expected)) {
      throw brokenSnapshot();
    }
  }

  const seenSuppliers = new Set<string>();
  const plans: PlannedOrder[] = [];
  let runningTotal = new Prisma.Decimal(0);
  for (const rawGroup of snapshot.groups as unknown[]) {
    if (!isRecord(rawGroup) || !Array.isArray(rawGroup.lines) || rawGroup.lines.length === 0) {
      throw brokenSnapshot();
    }
    const supplierId = readString(rawGroup, 'supplierId');
    if (seenSuppliers.has(supplierId)) {
      throw brokenSnapshot();
    }
    seenSuppliers.add(supplierId);
    const supplierName = readString(rawGroup, 'supplierName');
    const pickup = readString(rawGroup, 'pickup');
    const delivery = roundHalfUpMoney(readDecimal(readString(rawGroup, 'delivery')));
    const groupTotal = roundHalfUpMoney(readDecimal(readString(rawGroup, 'total')));
    if (delivery.lt(0)) {
      throw brokenSnapshot();
    }

    const lines: PlannedOrderLine[] = [];
    const seenOffers = new Set<string>();
    for (const rawLine of rawGroup.lines as unknown[]) {
      if (!isRecord(rawLine)) {
        throw brokenSnapshot();
      }
      const offerId = readString(rawLine, 'offerId');
      if (seenOffers.has(offerId)) {
        throw brokenSnapshot();
      }
      seenOffers.add(offerId);
      const quantity = readDecimal(readString(rawLine, 'quantity'));
      const price = roundHalfUpMoney(readDecimal(readString(rawLine, 'price')));
      const subtotal = roundHalfUpMoney(readDecimal(readString(rawLine, 'subtotal')));
      if (quantity.lte(0) || price.lt(0) || subtotal.lt(0)) {
        throw brokenSnapshot();
      }
      if (!computeSubtotal(quantity, price).eq(subtotal)) {
        throw brokenSnapshot();
      }
      lines.push({
        offerId,
        name: readString(rawLine, 'name'),
        unitCode: readString(rawLine, 'unitCode'),
        quantity,
        price,
        subtotal,
      });
    }
    const computedTotal = computeOrderTotal(
      lines.map((line) => line.subtotal),
      delivery,
    );
    if (!computedTotal.eq(groupTotal)) {
      throw brokenSnapshot();
    }
    runningTotal = runningTotal.plus(computedTotal);
    plans.push({ supplierId, supplierName, pickup, delivery, total: computedTotal, lines });
  }
  if (!roundHalfUpMoney(runningTotal).eq(expected)) {
    throw brokenSnapshot();
  }
  return plans;
}
