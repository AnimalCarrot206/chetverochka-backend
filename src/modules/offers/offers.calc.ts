import { Prisma } from '../../generated/prisma/client.js';

export const MONEY_SCALE = 2;

export function roundHalfUpMoney(value: Prisma.Decimal): Prisma.Decimal {
  return value.toDecimalPlaces(MONEY_SCALE, Prisma.Decimal.ROUND_HALF_UP);
}

export function computeSubtotal(
  quantity: Prisma.Decimal | string,
  price: Prisma.Decimal | string,
): Prisma.Decimal {
  return roundHalfUpMoney(new Prisma.Decimal(quantity).mul(new Prisma.Decimal(price)));
}

export function sumMoney(values: readonly Prisma.Decimal[]): Prisma.Decimal {
  return values.reduce((sum, value) => sum.plus(value), new Prisma.Decimal(0));
}

export function computeOrderTotal(
  subtotals: readonly Prisma.Decimal[],
  delivery: Prisma.Decimal | string,
): Prisma.Decimal {
  return roundHalfUpMoney(sumMoney(subtotals).plus(new Prisma.Decimal(delivery)));
}

export interface BudgetImpact {
  requestRemaining: string;
  requestExceeded: boolean;
  eventRequired: string;
  eventRemaining: string;
  eventExceeded: boolean;
}

export function computeBudgetImpact(params: {
  total: Prisma.Decimal;
  requestBudgetLimit: Prisma.Decimal;
  eventBudget: Prisma.Decimal;
  otherCommitted: Prisma.Decimal;
}): BudgetImpact {
  const { total, requestBudgetLimit, eventBudget, otherCommitted } = params;
  const requestRemaining = requestBudgetLimit.minus(total);
  const eventRequired = otherCommitted.plus(total);
  const eventRemaining = eventBudget.minus(eventRequired);
  return {
    requestRemaining: requestRemaining.toFixed(2),
    requestExceeded: total.gt(requestBudgetLimit),
    eventRequired: eventRequired.toFixed(2),
    eventRemaining: eventRemaining.toFixed(2),
    eventExceeded: eventRequired.gt(eventBudget),
  };
}
