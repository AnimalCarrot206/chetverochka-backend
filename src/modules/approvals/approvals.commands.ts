import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { Prisma, type Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { runSerializableTransaction } from '../../common/transaction-retry.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { lockEvent } from '../events/events.views.js';
import {
  assertVersion,
  formatRequestNumber,
  loadRequestCardById,
  lockAccessibleRequest,
  type RequestCardView,
} from '../requests/requests.views.js';
import { budgetExceededError, evaluateApprovalBudget } from './approvals.rules.js';
import type { ApproveRequestDto, RejectRequestDto, ReopenRequestDto } from './dto/approval.dto.js';

const ORGANIZER_ROLES: readonly Role[] = ['ORGANIZER'];
const ZERO = new Prisma.Decimal(0);

function parsePositiveLimit(value: string | undefined, field: string): Prisma.Decimal | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = new Prisma.Decimal(value);
  if (parsed.lte(0)) {
    throw validationError(field, 'Лимит должен быть больше нуля');
  }
  return parsed;
}

async function resolveOrganizerRequestReference(
  tx: Prisma.TransactionClient,
  requestId: string,
  actorId: string,
): Promise<{ eventId: string }> {
  if (!isUuid(requestId)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const reference = await tx.purchaseRequest.findFirst({
    where: {
      id: requestId,
      deletedAt: null,
      event: { organizerId: actorId, deletedAt: null },
    },
    select: { eventId: true },
  });
  if (reference === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return reference;
}

export class ApproveRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: ApproveRequestDto,
  ) {}
}

@CommandHandler(ApproveRequestCommand)
export class ApproveRequestHandler implements ICommandHandler<
  ApproveRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ApproveRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    const newBudgetLimit = parsePositiveLimit(dto.newBudgetLimit, 'newBudgetLimit');
    const newEventBudget = parsePositiveLimit(dto.newEventBudget, 'newEventBudget');
    const confirmIncrease = dto.confirmIncrease === true;

    return runSerializableTransaction(this.prisma, async (tx) => {
      const reference = await resolveOrganizerRequestReference(
        tx,
        command.requestId,
        command.actorId,
      );
      const event = await lockEvent(tx, reference.eventId, command.actorId);
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'REVIEW') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      if (locked.eventStatus !== 'PLANNING' && locked.eventStatus !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, dto.version);
      assertVersion(event.version, dto.eventVersion);

      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: {
          id: true,
          serial: true,
          purchaserId: true,
          revisionNo: true,
          budgetLimit: true,
          committed: true,
          eventId: true,
        },
      });
      if (requestRow.revisionNo !== dto.revisionNo) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Актуальная версия сметы изменилась');
      }

      const revision = await tx.revision.findUnique({
        where: {
          requestId_number: { requestId: locked.id, number: requestRow.revisionNo },
        },
        select: {
          id: true,
          number: true,
          total: true,
          decisions: { select: { kind: true } },
        },
      });
      if (revision === null) {
        throw new ApiError(409, 'INVALID_STATE', 'Утверждаемая версия сметы не найдена');
      }
      if (revision.decisions.some((decision) => decision.kind === 'APPROVE')) {
        throw new ApiError(409, 'INVALID_STATE', 'Версия сметы уже утверждалась');
      }

      const [committedAggregate, eventRow] = await Promise.all([
        tx.purchaseRequest.aggregate({
          where: {
            eventId: locked.eventId,
            id: { not: locked.id },
            deletedAt: null,
            status: { not: 'CANCELLED' },
          },
          _sum: { committed: true },
        }),
        tx.event.findUniqueOrThrow({
          where: { id: event.id },
          select: { budget: true },
        }),
      ]);
      const otherCommitted = committedAggregate._sum.committed ?? ZERO;

      const decision = evaluateApprovalBudget({
        total: revision.total,
        requestBudgetLimit: requestRow.budgetLimit,
        eventBudget: eventRow.budget,
        otherCommitted,
        confirmIncrease,
        ...(newBudgetLimit === undefined ? {} : { newBudgetLimit: newBudgetLimit.toFixed(2) }),
        ...(newEventBudget === undefined ? {} : { newEventBudget: newEventBudget.toFixed(2) }),
      });
      if (!decision.ok) {
        throw budgetExceededError(decision, {
          revisionNo: revision.number,
          revisionTotal: revision.total.toFixed(2),
        });
      }

      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: {
          status: 'APPROVED',
          committed: revision.total,
          budgetLimit: decision.budgetLimit,
          version: { increment: 1 },
        },
        select: { version: true },
      });

      let eventVersion = event.version;
      if (decision.eventBudgetChanged) {
        const updatedEvent = await tx.event.update({
          where: { id: event.id },
          data: { budget: decision.eventBudget, version: { increment: 1 } },
          select: { version: true },
        });
        eventVersion = updatedEvent.version;
      }

      await tx.decision.create({
        data: { revisionId: revision.id, actorId: command.actorId, kind: 'APPROVE' },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'approval.approved',
          changes: {
            from: locked.status,
            to: 'APPROVED',
            revisionId: revision.id,
            revisionNo: revision.number,
            total: revision.total.toFixed(2),
            committed: revision.total.toFixed(2),
            version: updated.version,
            budgetLimit: decision.budgetLimit.toFixed(2),
            budgetLimitChanged: decision.budgetLimitChanged,
            eventBudget: decision.eventBudget.toFixed(2),
            eventBudgetChanged: decision.eventBudgetChanged,
            eventVersion,
          },
          traceId: command.traceId,
        },
        tx,
      );

      if (requestRow.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: requestRow.purchaserId,
              dedupKey: `approval.approved:${locked.id}:${revision.number}`,
              type: 'approval.approved',
              text: `Смета №${revision.number} по заявке ${formatRequestNumber(requestRow.serial)} утверждена на сумму ${revision.total.toFixed(2)} ₽`,
              path: `/requests/${locked.id}`,
            },
          ],
          tx,
        );
      }

      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class RejectRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: RejectRequestDto,
  ) {}
}

@CommandHandler(RejectRequestCommand)
export class RejectRequestHandler implements ICommandHandler<
  RejectRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: RejectRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    return runSerializableTransaction(this.prisma, async (tx) => {
      const reference = await resolveOrganizerRequestReference(
        tx,
        command.requestId,
        command.actorId,
      );
      await lockEvent(tx, reference.eventId, command.actorId);
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'REVIEW') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, dto.version);
      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: { serial: true, purchaserId: true, revisionNo: true },
      });
      if (requestRow.revisionNo !== dto.revisionNo) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Актуальная версия сметы изменилась');
      }
      const revision = await tx.revision.findUnique({
        where: {
          requestId_number: { requestId: locked.id, number: requestRow.revisionNo },
        },
        select: { id: true, number: true },
      });
      if (revision === null) {
        throw new ApiError(409, 'INVALID_STATE', 'Отклоняемая версия сметы не найдена');
      }
      await tx.decision.create({
        data: {
          revisionId: revision.id,
          actorId: command.actorId,
          kind: 'REJECT',
          reason: dto.reason,
        },
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'REWORK', version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'approval.rejected',
          changes: {
            from: locked.status,
            to: 'REWORK',
            revisionId: revision.id,
            revisionNo: revision.number,
            reason: dto.reason,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      if (requestRow.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: requestRow.purchaserId,
              dedupKey: `approval.rejected:${locked.id}:${revision.number}`,
              type: 'approval.rejected',
              text: `Смета №${revision.number} по заявке ${formatRequestNumber(requestRow.serial)} отклонена: ${dto.reason}`,
              path: `/requests/${locked.id}`,
            },
          ],
          tx,
        );
      }
      return loadRequestCardById(tx, locked.id);
    });
  }
}

export class ReopenRequestCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: ReopenRequestDto,
  ) {}
}

@CommandHandler(ReopenRequestCommand)
export class ReopenRequestHandler implements ICommandHandler<
  ReopenRequestCommand,
  RequestCardView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ReopenRequestCommand): Promise<RequestCardView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    return runSerializableTransaction(this.prisma, async (tx) => {
      const reference = await resolveOrganizerRequestReference(
        tx,
        command.requestId,
        command.actorId,
      );
      await lockEvent(tx, reference.eventId, command.actorId);
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'APPROVED') {
        throw new ApiError(409, 'INVALID_STATE', 'Возврат возможен только из статуса APPROVED');
      }
      assertVersion(locked.version, dto.version);
      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: { serial: true, purchaserId: true, revisionNo: true, committed: true },
      });
      const ordersCount = await tx.purchaseOrder.count({
        where: { revision: { requestId: locked.id } },
      });
      if (ordersCount > 0) {
        throw new ApiError(409, 'INVALID_STATE', 'Заказы уже оформлены, возврат недоступен');
      }
      const revision = await tx.revision.findUnique({
        where: {
          requestId_number: { requestId: locked.id, number: requestRow.revisionNo },
        },
        select: { id: true, number: true },
      });
      if (revision === null) {
        throw new ApiError(409, 'INVALID_STATE', 'Утверждённая версия сметы не найдена');
      }
      await tx.decision.create({
        data: {
          revisionId: revision.id,
          actorId: command.actorId,
          kind: 'REOPEN',
          reason: dto.reason,
        },
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'REWORK', committed: ZERO, version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'approval.reopened',
          changes: {
            from: locked.status,
            to: 'REWORK',
            revisionId: revision.id,
            revisionNo: revision.number,
            reason: dto.reason,
            committedBefore: requestRow.committed.toFixed(2),
            committed: '0.00',
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      if (requestRow.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: requestRow.purchaserId,
              dedupKey: `approval.reopened:${locked.id}:${revision.number}`,
              type: 'approval.reopened',
              text: `Утверждённая смета №${revision.number} по заявке ${formatRequestNumber(requestRow.serial)} возвращена на доработку: ${dto.reason}`,
              path: `/requests/${locked.id}`,
            },
          ],
          tx,
        );
      }
      return loadRequestCardById(tx, locked.id);
    });
  }
}
