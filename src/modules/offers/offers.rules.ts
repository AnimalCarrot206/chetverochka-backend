import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { validationError } from '../../common/validation.js';
import type { OfferLineInputDto } from './dto/invitation.dto.js';

export interface ParsedOfferLine {
  itemId: string;
  price: Prisma.Decimal;
}

export function isExpired(expiresAt: Date, now: Date): boolean {
  return expiresAt.getTime() <= now.getTime();
}

export function expiryError(): ApiError {
  return new ApiError(422, 'INVITE_EXPIRED');
}

export function parseIsoDate(value: string, field: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw validationError(field, 'Некорректная дата');
  }
  return date;
}

export function parseMoneyAmount(
  raw: string,
  field: string,
  options: { allowZero: boolean },
): Prisma.Decimal {
  let amount: Prisma.Decimal;
  try {
    amount = new Prisma.Decimal(raw);
  } catch {
    throw validationError(field, 'Некорректная сумма');
  }
  if (amount.isNegative()) {
    throw validationError(field, 'Сумма не может быть отрицательной');
  }
  if (!options.allowZero && amount.lte(0)) {
    throw validationError(field, 'Сумма должна быть больше нуля');
  }
  if (amount.decimalPlaces() > 2) {
    throw validationError(field, 'Не более двух знаков после запятой');
  }
  return amount;
}

export function assertExpiresAtValid(expiresAt: Date, now: Date, deadline: Date): void {
  if (isExpired(expiresAt, now)) {
    throw validationError('expiresAt', 'Срок ответа должен быть в будущем');
  }
  if (expiresAt.getTime() > deadline.getTime()) {
    throw validationError('expiresAt', 'Срок ответа не может быть позже срока поставки');
  }
}

export function assertSupplyAtValid(supplyAt: Date, now: Date, deadline: Date): void {
  if (isExpired(supplyAt, now)) {
    throw validationError('supplyAt', 'Срок готовности должен быть в будущем');
  }
  if (supplyAt.getTime() > deadline.getTime()) {
    throw validationError('supplyAt', 'Срок готовности не может быть позже срока поставки');
  }
}

export function parseOfferLines(
  lines: readonly OfferLineInputDto[],
  itemIds: ReadonlySet<string>,
): ParsedOfferLine[] {
  const seen = new Set<string>();
  const parsed: ParsedOfferLine[] = [];
  lines.forEach((line, index) => {
    const field = `lines.${index}`;
    if (!itemIds.has(line.itemId)) {
      throw validationError(`${field}.itemId`, 'Позиция не найдена в заявке');
    }
    if (seen.has(line.itemId)) {
      throw validationError(`${field}.itemId`, 'Позиция указана повторно');
    }
    seen.add(line.itemId);
    const price = parseMoneyAmount(line.price, `${field}.price`, { allowZero: false });
    parsed.push({ itemId: line.itemId, price });
  });
  return parsed;
}
