import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { Prisma, type Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type {
  CreateCommentDto,
  CreateItemDto,
  CreateRequestDto,
  RequestReasonDto,
  UpdateItemDto,
  UpdateRequestDto,
} from './dto/request.dto.js';
import {
  CSV_MAX_BYTES,
  invalidCsvError,
  parseRequestCsv,
  type UploadedCsvFile,
} from './requests.csv.js';
import {
  REQUEST_SELECT,
  assertCanEditItems,
  assertNoDuplicate,
  assertVersion,
  formatRequestNumber,
  itemsMatch,
  loadRequestCardById,
  lockAccessibleRequest,
  normalizeNullableText,
  resolveCreateItemInput,
  resolveUpdateItemInput,
  type DuplicateCandidate,
  type RequestCardView,
} from './requests.views.js';

const ORGANIZER_ROLES: readonly Role[] = ['ORGANIZER'];
const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];
const ORGANIZER_OR_PURCHASER: readonly Role[] = ['ORGANIZER', 'PURCHASER'];
const CANCEL_ALLOWED_STATUSES = ['DRAFT', 'NEW', 'COLLECTING', 'REVIEW', 'REWORK', 'APPROVED'];

function parseDate(value: string, field: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw validationError(field, 'Некорректная дата');
  }
  return date;
}

function parseBudgetLimit(value: string): Prisma.Decimal {
  const limit = new Prisma.Decimal(value);
  if (limit.lte(0)) {
    throw validationError('budgetLimit', 'Лимит заявки должен быть больше нуля');
  }
  return limit;
}

function assertDeadlineWithinEvent(deadline: Date, eventEndAt: Date): void {
  if (deadline.getTime() > eventEndAt.getTime()) {
    throw validationError('deadline', 'Срок поставки не может быть позже окончания мероприятия');
  }
}

export class CreateRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly dto: CreateRequestDto,
  ) {}
}

@CommandHandler(CreateRequestCommand)
export class CreateRequestHandler implements ICommandHandler<
  CreateRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: CreateRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    const deadline = parseDate(dto.deadline, 'deadline');
    const budgetLimit = parseBudgetLimit(dto.budgetLimit);
    return this.prisma.$transaction(async (tx) => {
      const event = await tx.event.findFirst({
        where: { id: dto.eventId, organizerId: command.actorId, deletedAt: null },
        select: { id: true, status: true, endAt: true },
      });
      if (event === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (event.status !== 'PLANNING' && event.status !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertDeadlineWithinEvent(deadline, event.endAt);
      const created = await tx.purchaseRequest.create({
        data: {
          eventId: event.id,
          title: dto.title,
          deadline,
          budgetLimit,
          note: normalizeNullableText(dto.note),
        },
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: created.id,
          action: 'create',
          changes: { status: created.status, version: created.version },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, created.id);
    });
  }
}

export class UpdateRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: UpdateRequestDto,
  ) {}
}

@CommandHandler(UpdateRequestCommand)
export class UpdateRequestHandler implements ICommandHandler<
  UpdateRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: UpdateRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    const hasChanges =
      dto.title !== undefined ||
      dto.deadline !== undefined ||
      dto.budgetLimit !== undefined ||
      dto.note !== undefined;
    if (!hasChanges) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'DRAFT') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, dto.version);
      const existing = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: {
          deadline: true,
          event: { select: { endAt: true } },
        },
      });
      const deadline =
        dto.deadline === undefined ? existing.deadline : parseDate(dto.deadline, 'deadline');
      assertDeadlineWithinEvent(deadline, existing.event.endAt);
      const budgetLimit =
        dto.budgetLimit === undefined ? undefined : parseBudgetLimit(dto.budgetLimit);

      const data: Prisma.PurchaseRequestUncheckedUpdateInput = {
        version: { increment: 1 },
      };
      const changedFields: string[] = [];
      if (dto.title !== undefined) {
        data.title = dto.title;
        changedFields.push('title');
      }
      if (dto.deadline !== undefined) {
        data.deadline = deadline;
        changedFields.push('deadline');
      }
      if (budgetLimit !== undefined) {
        data.budgetLimit = budgetLimit;
        changedFields.push('budgetLimit');
      }
      if (dto.note !== undefined) {
        data.note = normalizeNullableText(dto.note);
        changedFields.push('note');
      }
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data,
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'update',
          changes: { fields: changedFields, version: updated.version },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class DeleteRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(DeleteRequestCommand)
export class DeleteRequestHandler implements ICommandHandler<DeleteRequestCommand, void> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: DeleteRequestCommand): Promise<void> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'DRAFT') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.version);
      const [items, invites, revisions, comments, documents] = await Promise.all([
        tx.item.count({ where: { requestId: locked.id, deletedAt: null } }),
        tx.invitation.count({ where: { requestId: locked.id } }),
        tx.revision.count({ where: { requestId: locked.id } }),
        tx.comment.count({ where: { requestId: locked.id } }),
        tx.document.count({ where: { requestId: locked.id } }),
      ]);
      if (items + invites + revisions + comments + documents > 0) {
        throw new ApiError(409, 'INVALID_STATE', 'Черновик с зависимостями удалить нельзя');
      }
      await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'delete',
          changes: { version: locked.version + 1 },
          traceId: command.traceId,
        },
        tx,
      );
    });
  }
}

export class AddItemCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: CreateItemDto,
  ) {}
}

@CommandHandler(AddItemCommand)
export class AddItemHandler implements ICommandHandler<AddItemCommand, RequestCardView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: AddItemCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_OR_PURCHASER);
    const { dto } = command;
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      await assertCanEditItems(tx, locked, command.actorRole);
      assertVersion(locked.version, dto.version);
      const resolved = await resolveCreateItemInput(tx, dto);
      await assertNoDuplicate(tx, locked.id, resolved, dto.allowDuplicate ?? false);
      const item = await tx.item.create({
        data: {
          requestId: locked.id,
          productId: resolved.productId,
          name: resolved.name,
          categoryId: resolved.categoryId,
          unitId: resolved.unitId,
          quantity: resolved.quantity,
          details: resolved.details,
        },
        select: { id: true, name: true, quantity: true },
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'item.added',
          changes: {
            itemId: item.id,
            name: item.name,
            quantity: item.quantity.toFixed(3),
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class UpdateItemCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly itemId: string,
    public readonly dto: UpdateItemDto,
  ) {}
}

@CommandHandler(UpdateItemCommand)
export class UpdateItemHandler implements ICommandHandler<UpdateItemCommand, RequestCardView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: UpdateItemCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_OR_PURCHASER);
    const { dto } = command;
    const hasChanges =
      dto.productId !== undefined ||
      dto.name !== undefined ||
      dto.categoryId !== undefined ||
      dto.unitId !== undefined ||
      dto.quantity !== undefined ||
      dto.details !== undefined;
    if (!hasChanges) {
      throw validationError('body', 'Укажите хотя бы одно поле для изменения');
    }
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      await assertCanEditItems(tx, locked, command.actorRole);
      assertVersion(locked.version, dto.version);
      if (!isUuid(command.itemId)) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const existing = await tx.item.findFirst({
        where: { id: command.itemId, requestId: locked.id, deletedAt: null },
        select: {
          id: true,
          productId: true,
          name: true,
          categoryId: true,
          unitId: true,
          quantity: true,
          details: true,
        },
      });
      if (existing === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const resolved = await resolveUpdateItemInput(tx, dto, existing);
      await assertNoDuplicate(tx, locked.id, resolved, dto.allowDuplicate ?? false, existing.id);
      const item = await tx.item.update({
        where: { id: existing.id },
        data: {
          productId: resolved.productId,
          name: resolved.name,
          categoryId: resolved.categoryId,
          unitId: resolved.unitId,
          quantity: resolved.quantity,
          details: resolved.details,
        },
        select: { id: true, name: true, quantity: true },
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'item.updated',
          changes: {
            itemId: item.id,
            name: item.name,
            quantity: item.quantity.toFixed(3),
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class DeleteItemCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly itemId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(DeleteItemCommand)
export class DeleteItemHandler implements ICommandHandler<DeleteItemCommand, void> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: DeleteItemCommand): Promise<void> {
    assertRole(command.actorRole, ORGANIZER_OR_PURCHASER);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      await assertCanEditItems(tx, locked, command.actorRole);
      assertVersion(locked.version, command.version);
      if (!isUuid(command.itemId)) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const existing = await tx.item.findFirst({
        where: { id: command.itemId, requestId: locked.id, deletedAt: null },
        select: { id: true },
      });
      if (existing === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      await tx.item.update({
        where: { id: existing.id },
        data: { deletedAt: new Date() },
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'item.deleted',
          changes: { itemId: existing.id, version: updated.version },
          traceId: command.traceId,
        },
        tx,
      );
    });
  }
}

export class ImportItemsCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: { version: number; allowDuplicate?: boolean },
    public readonly file: UploadedCsvFile | undefined,
  ) {}
}

@CommandHandler(ImportItemsCommand)
export class ImportItemsHandler implements ICommandHandler<ImportItemsCommand, RequestCardView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: ImportItemsCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_OR_PURCHASER);
    if (command.file === undefined) {
      throw validationError('file', 'Прикрепите CSV-файл');
    }
    if (command.file.size > CSV_MAX_BYTES || command.file.buffer.length > CSV_MAX_BYTES) {
      throw new ApiError(413, 'FILE_TOO_LARGE', 'Размер CSV-файла не должен превышать 1 МиБ');
    }
    const [categories, units] = await Promise.all([
      this.prisma.category.findMany({
        where: { active: true },
        select: { id: true, name: true, active: true },
      }),
      this.prisma.unit.findMany({
        where: { active: true },
        select: { id: true, code: true, fractional: true, active: true },
      }),
    ]);
    const parsed = parseRequestCsv(command.file.buffer.toString('utf8'), {
      categories,
      units,
    });
    if (!parsed.ok) {
      throw invalidCsvError(parsed.errors);
    }
    if (parsed.items.length === 0) {
      throw invalidCsvError([
        { field: 'file', column: 'file', row: 2, reason: 'Файл не содержит строк с позициями' },
      ]);
    }
    const allowDuplicate = command.dto.allowDuplicate ?? false;

    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      await assertCanEditItems(tx, locked, command.actorRole);
      assertVersion(locked.version, command.dto.version);

      if (!allowDuplicate) {
        const existing = await tx.item.findMany({
          where: { requestId: locked.id, deletedAt: null },
          select: {
            id: true,
            productId: true,
            name: true,
            unitId: true,
            details: true,
            quantity: true,
          },
        });
        const accepted: { row: number; candidate: DuplicateCandidate }[] = [];
        for (const row of parsed.items) {
          const candidate: DuplicateCandidate = {
            productId: null,
            name: row.name,
            unitId: row.unitId,
            details: row.details,
          };
          const match = existing.find((item) => itemsMatch(candidate, item));
          if (match !== undefined) {
            throw new ApiError(409, 'DUPLICATE_ITEM', undefined, {
              details: {
                row: row.row,
                column: 'name',
                matches: [
                  {
                    id: match.id,
                    name: match.name,
                    productId: match.productId,
                    unitId: match.unitId,
                    details: match.details,
                    quantity: match.quantity.toFixed(3),
                  },
                ],
              },
            });
          }
          const rowMatch = accepted.find((entry) => itemsMatch(candidate, entry.candidate));
          if (rowMatch !== undefined) {
            throw new ApiError(409, 'DUPLICATE_ITEM', undefined, {
              details: {
                row: row.row,
                column: 'name',
                matches: [{ row: rowMatch.row, name: rowMatch.candidate.name }],
              },
            });
          }
          accepted.push({ row: row.row, candidate });
        }
      }

      await tx.item.createMany({
        data: parsed.items.map((row) => ({
          requestId: locked.id,
          productId: null,
          name: row.name,
          categoryId: row.categoryId,
          unitId: row.unitId,
          quantity: row.quantity,
          details: row.details,
        })),
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { version: { increment: 1 } },
        select: { version: true, serial: true, title: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'items.imported',
          changes: { count: parsed.items.length, version: updated.version },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class SubmitRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(SubmitRequestCommand)
export class SubmitRequestHandler implements ICommandHandler<
  SubmitRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: SubmitRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'DRAFT') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      if (locked.eventStatus !== 'PLANNING' && locked.eventStatus !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.version);
      const current = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: { deadline: true },
      });
      if (current.deadline.getTime() <= Date.now()) {
        throw validationError('deadline', 'Срок поставки должен быть в будущем');
      }
      const itemCount = await tx.item.count({
        where: { requestId: locked.id, deletedAt: null },
      });
      if (itemCount === 0) {
        throw new ApiError(409, 'INVALID_STATE', 'В заявке должна быть хотя бы одна позиция');
      }
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'NEW', version: { increment: 1 } },
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'submit',
          changes: { from: 'DRAFT', to: 'NEW', version: updated.version },
          traceId: command.traceId,
        },
        tx,
      );
      const purchasers = await tx.user.findMany({
        where: { role: 'PURCHASER', status: 'ACTIVE', deletedAt: null },
        select: { id: true },
      });
      await this.notifications.createMany(
        purchasers.map((purchaser) => ({
          userId: purchaser.id,
          dedupKey: `request.published:${locked.id}:${updated.version}`,
          type: 'request.published',
          text: `Новая заявка ${formatRequestNumber(updated.serial)}: ${updated.title}`,
          path: '/requests/free',
        })),
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class ClaimRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(ClaimRequestCommand)
export class ClaimRequestHandler implements ICommandHandler<ClaimRequestCommand, RequestCardView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ClaimRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, PURCHASER_ROLES);
    if (!isUuid(command.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; serial: number; title: string; version: number; eventId: string }[]
      >`
        UPDATE "PurchaseRequest" r
        SET "purchaserId" = ${command.actorId}::uuid,
            status = 'COLLECTING'::"RequestStatus",
            version = r.version + 1,
            "updatedAt" = NOW()
        WHERE r.id = ${command.requestId}::uuid
          AND r."deletedAt" IS NULL
          AND r.status = 'NEW'::"RequestStatus"
          AND r."purchaserId" IS NULL
          AND r.version = ${command.version}
          AND EXISTS (
            SELECT 1 FROM "Event" e
            WHERE e.id = r."eventId"
              AND e."deletedAt" IS NULL
              AND e.status IN ('PLANNING'::"EventStatus", 'ACTIVE'::"EventStatus")
          )
        RETURNING r.id, r.serial, r.title, r.version, r."eventId"
      `;
      const updated = rows[0];
      if (updated === undefined) {
        const existing = await tx.purchaseRequest.findFirst({
          where: { id: command.requestId },
          select: {
            status: true,
            purchaserId: true,
            version: true,
            deletedAt: true,
            event: { select: { status: true, deletedAt: true } },
          },
        });
        if (existing === null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        if (existing.deletedAt !== null || existing.event.deletedAt !== null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        if (existing.purchaserId !== null || existing.status === 'COLLECTING') {
          throw new ApiError(409, 'ALREADY_CLAIMED', undefined, {
            details: { version: existing.version },
          });
        }
        if (existing.status !== 'NEW') {
          throw new ApiError(409, 'INVALID_STATE');
        }
        if (existing.event.status !== 'PLANNING' && existing.event.status !== 'ACTIVE') {
          throw new ApiError(409, 'INVALID_STATE');
        }
        if (existing.version !== command.version) {
          throw new ApiError(409, 'VERSION_CONFLICT', undefined, {
            details: { version: existing.version },
          });
        }
        throw new ApiError(409, 'ALREADY_CLAIMED', undefined, {
          details: { version: existing.version },
        });
      }

      const event = await tx.event.findUniqueOrThrow({
        where: { id: updated.eventId },
        select: { organizerId: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: updated.id,
          action: 'claim',
          changes: {
            status: 'COLLECTING',
            purchaserId: command.actorId,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      await this.notifications.createMany(
        [
          {
            userId: event.organizerId,
            dedupKey: `request.claimed:${updated.id}:${updated.version}`,
            type: 'request.claimed',
            text: `Заявка ${formatRequestNumber(updated.serial)} взята в работу`,
            path: `/requests/${updated.id}`,
          },
        ],
        tx,
      );
      return loadRequestCardById(tx, updated.id);
    });
  }
}

export class NextRoundCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: RequestReasonDto,
  ) {}
}

@CommandHandler(NextRoundCommand)
export class NextRoundHandler implements ICommandHandler<NextRoundCommand, RequestCardView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: NextRoundCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, PURCHASER_ROLES);
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'COLLECTING' && locked.status !== 'REVIEW') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.dto.version);
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'REWORK', round: { increment: 1 }, version: { increment: 1 } },
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'next_round',
          changes: {
            from: locked.status,
            to: 'REWORK',
            round: updated.round,
            reason: command.dto.reason,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      await this.notifications.createMany(
        [
          {
            userId: locked.organizerId,
            dedupKey: `request.next_round:${locked.id}:${updated.version}`,
            type: 'request.next_round',
            text: `Закупщик начал новый раунд по заявке ${formatRequestNumber(updated.serial)}`,
            path: `/requests/${updated.id}`,
          },
        ],
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class CancelRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: RequestReasonDto,
  ) {}
}

@CommandHandler(CancelRequestCommand)
export class CancelRequestHandler implements ICommandHandler<
  CancelRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: CancelRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    if (!isUuid(command.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const reference = await tx.purchaseRequest.findFirst({
        where: { id: command.requestId, deletedAt: null },
        select: { eventId: true },
      });
      if (reference === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      await tx.$queryRaw`
        SELECT id FROM "Event" WHERE id = ${reference.eventId}::uuid FOR UPDATE
      `;
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (!CANCEL_ALLOWED_STATUSES.includes(locked.status)) {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.dto.version);
      const orders = await tx.purchaseOrder.count({
        where: { revision: { requestId: locked.id } },
      });
      if (orders > 0) {
        throw new ApiError(409, 'INVALID_STATE', 'Нельзя отменить заявку с заказами');
      }
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: {
          status: 'CANCELLED',
          committed: new Prisma.Decimal(0),
          version: { increment: 1 },
        },
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'cancel',
          changes: {
            from: locked.status,
            to: 'CANCELLED',
            reason: command.dto.reason,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      if (updated.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: updated.purchaserId,
              dedupKey: `request.cancelled:${updated.id}:${updated.version}`,
              type: 'request.cancelled',
              text: `Заявка ${formatRequestNumber(updated.serial)} отменена организатором`,
              path: `/requests/${updated.id}`,
            },
          ],
          tx,
        );
      }
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class ArchiveRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(ArchiveRequestCommand)
export class ArchiveRequestHandler implements ICommandHandler<
  ArchiveRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async execute(command: ArchiveRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'COMPLETED' && locked.status !== 'CANCELLED') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.version);
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'ARCHIVED', version: { increment: 1 } },
        select: REQUEST_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'archive',
          changes: { from: locked.status, to: 'ARCHIVED', version: updated.version },
          traceId: command.traceId,
        },
        tx,
      );
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class CreateCommentCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: CreateCommentDto,
  ) {}
}

export interface CommentView {
  id: string;
  requestId: string;
  authorId: string;
  text: string;
  createdAt: Date;
}

@CommandHandler(CreateCommentCommand)
export class CreateCommentHandler implements ICommandHandler<CreateCommentCommand, CommentView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: CreateCommentCommand): Promise<CommentView> {
    assertRole(command.actorRole, ORGANIZER_OR_PURCHASER);
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status === 'ARCHIVED') {
        throw new ApiError(409, 'INVALID_STATE', 'Архивная заявка доступна только для чтения');
      }
      const comment = await tx.comment.create({
        data: {
          requestId: locked.id,
          authorId: command.actorId,
          text: command.dto.text,
        },
        select: {
          id: true,
          requestId: true,
          authorId: true,
          text: true,
          createdAt: true,
        },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'comment.added',
          changes: { commentId: comment.id },
          traceId: command.traceId,
        },
        tx,
      );
      const counterpart =
        command.actorId === locked.organizerId ? locked.purchaserId : locked.organizerId;
      if (counterpart !== null && counterpart !== command.actorId) {
        await this.notifications.createMany(
          [
            {
              userId: counterpart,
              dedupKey: `request.comment:${comment.id}`,
              type: 'request.comment',
              text: 'Новый комментарий к заявке',
              path: `/requests/${locked.id}`,
            },
          ],
          tx,
        );
      }
      return comment;
    });
  }
}
