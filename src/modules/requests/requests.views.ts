import { Prisma, type RequestStatus, type Role } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import type { CreateItemDto, UpdateItemDto } from './dto/request.dto.js';

export const REQUEST_SELECT = {
  id: true,
  serial: true,
  eventId: true,
  title: true,
  deadline: true,
  budgetLimit: true,
  note: true,
  purchaserId: true,
  status: true,
  round: true,
  revisionNo: true,
  committed: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PurchaseRequestSelect;

export const ITEM_SELECT = {
  id: true,
  productId: true,
  name: true,
  categoryId: true,
  unitId: true,
  details: true,
  quantity: true,
} satisfies Prisma.ItemSelect;

export type RequestRow = Prisma.PurchaseRequestGetPayload<{ select: typeof REQUEST_SELECT }>;
export type ItemRow = Prisma.ItemGetPayload<{ select: typeof ITEM_SELECT }>;
export type RequestsDb = Prisma.TransactionClient;

export interface ItemView {
  id: string;
  productId: string | null;
  name: string;
  categoryId: string;
  unitId: string;
  details: string | null;
  quantity: string;
}

export interface RequestView {
  id: string;
  number: string;
  eventId: string;
  title: string;
  deadline: Date;
  budgetLimit: string;
  note: string | null;
  purchaserId: string | null;
  status: RequestStatus;
  round: number;
  revisionNo: number;
  committed: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface RequestCardView extends RequestView {
  items: ItemView[];
}

export interface QueueRequestView {
  id: string;
  number: string;
  title: string;
  deadline: Date;
  itemCount: number;
  version: number;
}

export function formatRequestNumber(serial: number): string {
  return `REQ-${String(serial).padStart(6, '0')}`;
}

export function toItemView(row: ItemRow): ItemView {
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

export function toRequestView(row: RequestRow): RequestView {
  return {
    id: row.id,
    number: formatRequestNumber(row.serial),
    eventId: row.eventId,
    title: row.title,
    deadline: row.deadline,
    budgetLimit: row.budgetLimit.toFixed(2),
    note: row.note,
    purchaserId: row.purchaserId,
    status: row.status,
    round: row.round,
    revisionNo: row.revisionNo,
    committed: row.committed.toFixed(2),
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function requestAccessWhere(
  actorId: string,
  actorRole: Role,
): Prisma.PurchaseRequestWhereInput {
  if (actorRole === 'ORGANIZER') {
    return { event: { organizerId: actorId, deletedAt: null } };
  }
  if (actorRole === 'PURCHASER') {
    return { purchaserId: actorId };
  }
  throw new ApiError(403, 'FORBIDDEN');
}

export async function loadRequestCard(
  db: RequestsDb,
  where: Prisma.PurchaseRequestWhereInput,
): Promise<RequestCardView> {
  const row = await db.purchaseRequest.findFirst({ where, select: REQUEST_SELECT });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const items = await db.item.findMany({
    where: { requestId: row.id, deletedAt: null },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
    select: ITEM_SELECT,
  });
  return { ...toRequestView(row), items: items.map(toItemView) };
}

export async function loadRequestCardById(
  db: RequestsDb,
  requestId: string,
): Promise<RequestCardView> {
  if (!isUuid(requestId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return loadRequestCard(db, { id: requestId, deletedAt: null });
}

export interface LockedRequest {
  id: string;
  eventId: string;
  purchaserId: string | null;
  status: RequestStatus;
  round: number;
  version: number;
  organizerId: string;
  eventStatus: string;
  eventDeletedAt: Date | null;
}

export async function lockRequest(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<LockedRequest | undefined> {
  if (!isUuid(id)) {
    return undefined;
  }
  const rows = await tx.$queryRaw<LockedRequest[]>`
    SELECT r.id, r."eventId", r."purchaserId", r.status, r.round, r.version,
      e."organizerId", e.status AS "eventStatus", e."deletedAt" AS "eventDeletedAt"
    FROM "PurchaseRequest" r
    JOIN "Event" e ON e.id = r."eventId"
    WHERE r.id = ${id}::uuid AND r."deletedAt" IS NULL
    FOR UPDATE OF r
  `;
  return rows[0];
}

export function canAccessLocked(locked: LockedRequest, actorId: string, actorRole: Role): boolean {
  if (locked.eventDeletedAt !== null) {
    return false;
  }
  if (actorRole === 'ORGANIZER') {
    return locked.organizerId === actorId;
  }
  if (actorRole === 'PURCHASER') {
    return locked.purchaserId === actorId;
  }
  return false;
}

export async function lockAccessibleRequest(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
  actorRole: Role,
): Promise<LockedRequest> {
  const locked = await lockRequest(tx, id);
  if (locked === undefined || !canAccessLocked(locked, actorId, actorRole)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return locked;
}

export function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw new ApiError(409, 'VERSION_CONFLICT');
  }
}

export async function assertCanEditItems(
  tx: Prisma.TransactionClient,
  locked: LockedRequest,
  actorRole: Role,
): Promise<void> {
  if (actorRole === 'ORGANIZER') {
    if (locked.status !== 'DRAFT') {
      throw new ApiError(409, 'INVALID_STATE');
    }
    return;
  }
  if (actorRole === 'PURCHASER') {
    if (locked.status !== 'REWORK') {
      throw new ApiError(409, 'INVALID_STATE');
    }
    const invites = await tx.invitation.count({
      where: { requestId: locked.id, round: locked.round },
    });
    if (invites > 0) {
      throw new ApiError(
        409,
        'INVALID_STATE',
        'В текущем раунде уже есть приглашения, правка строк недоступна',
      );
    }
    return;
  }
  throw new ApiError(403, 'FORBIDDEN');
}

export function normalizeNullableText(value: string | null | undefined): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

export function normalizeText(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export interface DuplicateCandidate {
  productId: string | null;
  name: string;
  unitId: string;
  details: string | null;
}

export function itemsMatch(a: DuplicateCandidate, b: DuplicateCandidate): boolean {
  const sameDetails = normalizeText(a.details) === normalizeText(b.details);
  if (sameDetails && a.productId !== null && a.productId === b.productId) {
    return true;
  }
  return normalizeText(a.name) === normalizeText(b.name) && a.unitId === b.unitId && sameDetails;
}

export async function assertNoDuplicate(
  tx: Prisma.TransactionClient,
  requestId: string,
  candidate: DuplicateCandidate,
  allowDuplicate: boolean,
  excludeItemId?: string,
): Promise<void> {
  if (allowDuplicate) {
    return;
  }
  const existing = await tx.item.findMany({
    where: {
      requestId,
      deletedAt: null,
      ...(excludeItemId === undefined ? {} : { id: { not: excludeItemId } }),
    },
    select: { id: true, productId: true, name: true, unitId: true, details: true, quantity: true },
  });
  const matches = existing.filter((item) => itemsMatch(candidate, item));
  if (matches.length > 0) {
    throw new ApiError(409, 'DUPLICATE_ITEM', undefined, {
      details: {
        matches: matches.map((item) => ({
          id: item.id,
          productId: item.productId,
          name: item.name,
          unitId: item.unitId,
          details: item.details,
          quantity: item.quantity.toFixed(3),
        })),
      },
    });
  }
}

export type QuantityParseResult =
  { ok: true; value: Prisma.Decimal } | { ok: false; reason: string };

export function parseQuantityValue(
  raw: string,
  fractional: boolean,
  allowComma = false,
): QuantityParseResult {
  let normalized = raw.trim();
  if (allowComma) {
    if (normalized.includes(',') && normalized.includes('.')) {
      return { ok: false, reason: 'Используйте точку или запятую, но не обе одновременно' };
    }
    normalized = normalized.replace(',', '.');
  } else if (normalized.includes(',')) {
    return { ok: false, reason: 'Используйте точку как десятичный разделитель' };
  }
  if (!/^\d{1,9}(\.\d{1,3})?$/.test(normalized)) {
    return {
      ok: false,
      reason:
        'Количество должно быть положительным числом с не более чем тремя знаками после запятой',
    };
  }
  const value = new Prisma.Decimal(normalized);
  if (value.lte(0)) {
    return { ok: false, reason: 'Количество должно быть больше нуля' };
  }
  if (!fractional && !value.toFixed(3).endsWith('.000')) {
    return { ok: false, reason: 'Для штучной единицы количество должно быть целым' };
  }
  return { ok: true, value };
}

export function parseQuantityOrThrow(
  raw: string,
  fractional: boolean,
  allowComma = false,
): Prisma.Decimal {
  const result = parseQuantityValue(raw, fractional, allowComma);
  if (!result.ok) {
    throw new ApiError(400, 'INVALID_QUANTITY', result.reason, {
      details: { fields: [{ field: 'quantity', column: 'quantity', reason: result.reason }] },
    });
  }
  return result.value;
}

export interface ResolvedItemInput {
  productId: string | null;
  name: string;
  categoryId: string;
  unitId: string;
  quantity: Prisma.Decimal;
  details: string | null;
}

export async function resolveCreateItemInput(
  tx: Prisma.TransactionClient,
  dto: CreateItemDto,
): Promise<ResolvedItemInput> {
  const hasManual =
    dto.name !== undefined || dto.categoryId !== undefined || dto.unitId !== undefined;
  if (dto.productId !== undefined) {
    if (hasManual) {
      throw validationError('productId', 'Укажите productId либо name, categoryId и unitId');
    }
    const product = await tx.product.findFirst({
      where: { id: dto.productId, deletedAt: null },
      select: {
        id: true,
        name: true,
        details: true,
        categoryId: true,
        unitId: true,
        unit: { select: { fractional: true } },
      },
    });
    if (product === null) {
      throw validationError('productId', 'Товар не найден или удалён');
    }
    const details =
      dto.details === undefined ? product.details : normalizeNullableText(dto.details);
    const quantity = parseQuantityOrThrow(dto.quantity, product.unit.fractional);
    return {
      productId: product.id,
      name: product.name,
      categoryId: product.categoryId,
      unitId: product.unitId,
      quantity,
      details,
    };
  }
  if (dto.name === undefined || dto.categoryId === undefined || dto.unitId === undefined) {
    throw validationError('productId', 'Укажите productId либо name, categoryId и unitId');
  }
  if (dto.name === '') {
    throw validationError('name', 'Укажите название позиции');
  }
  const category = await tx.category.findFirst({
    where: { id: dto.categoryId, active: true },
    select: { id: true },
  });
  if (category === null) {
    throw validationError('categoryId', 'Категория не найдена');
  }
  const unit = await tx.unit.findFirst({
    where: { id: dto.unitId, active: true },
    select: { id: true, fractional: true },
  });
  if (unit === null) {
    throw validationError('unitId', 'Единица не найдена');
  }
  const quantity = parseQuantityOrThrow(dto.quantity, unit.fractional);
  return {
    productId: null,
    name: dto.name,
    categoryId: category.id,
    unitId: unit.id,
    quantity,
    details: normalizeNullableText(dto.details),
  };
}

export interface ExistingItemInput {
  productId: string | null;
  name: string;
  categoryId: string;
  unitId: string;
  quantity: Prisma.Decimal;
  details: string | null;
}

export async function resolveUpdateItemInput(
  tx: Prisma.TransactionClient,
  dto: UpdateItemDto,
  existing: ExistingItemInput,
): Promise<ResolvedItemInput> {
  const hasManual =
    dto.name !== undefined || dto.categoryId !== undefined || dto.unitId !== undefined;
  if (dto.productId !== undefined && hasManual) {
    throw validationError('productId', 'Укажите productId либо name, categoryId и unitId');
  }

  let productId = existing.productId;
  let name = existing.name;
  let categoryId = existing.categoryId;
  let unitId = existing.unitId;
  let details = existing.details;
  let unitActiveRequired = false;

  if (dto.productId !== undefined) {
    const product = await tx.product.findFirst({
      where: { id: dto.productId, deletedAt: null },
      select: {
        id: true,
        name: true,
        details: true,
        categoryId: true,
        unitId: true,
      },
    });
    if (product === null) {
      throw validationError('productId', 'Товар не найден или удалён');
    }
    productId = product.id;
    name = product.name;
    categoryId = product.categoryId;
    unitId = product.unitId;
    details = dto.details === undefined ? product.details : normalizeNullableText(dto.details);
  } else {
    if (hasManual) {
      productId = null;
      unitActiveRequired = true;
      if (dto.name !== undefined) {
        name = dto.name;
      }
      if (dto.categoryId !== undefined) {
        const category = await tx.category.findFirst({
          where: { id: dto.categoryId, active: true },
          select: { id: true },
        });
        if (category === null) {
          throw validationError('categoryId', 'Категория не найдена');
        }
        categoryId = category.id;
      }
      if (dto.unitId !== undefined) {
        const unit = await tx.unit.findFirst({
          where: { id: dto.unitId, active: true },
          select: { id: true },
        });
        if (unit === null) {
          throw validationError('unitId', 'Единица не найдена');
        }
        unitId = unit.id;
      }
    }
    if (dto.details !== undefined) {
      details = normalizeNullableText(dto.details);
    }
  }

  const unit = await tx.unit.findFirst({
    where: { id: unitId, ...(unitActiveRequired ? { active: true } : {}) },
    select: { fractional: true },
  });
  if (unit === null) {
    throw validationError('unitId', 'Единица не найдена');
  }
  const rawQuantity = dto.quantity ?? existing.quantity.toFixed(3);
  const quantity = parseQuantityOrThrow(rawQuantity, unit.fractional);
  return { productId, name, categoryId, unitId, quantity, details };
}
