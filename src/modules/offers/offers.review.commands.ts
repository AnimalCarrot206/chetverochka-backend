import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { Prisma, type Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  assertVersion,
  formatRequestNumber,
  loadRequestCardById,
  lockAccessibleRequest,
  type RequestCardView,
} from '../requests/requests.views.js';
import type { ReviewDto } from './dto/estimate.dto.js';
import {
  REVISION_SELECT,
  buildSnapshot,
  toRevisionView,
  type RevisionView,
} from './offers.estimate.js';

const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];

export interface SubmitReviewResult {
  revision: RevisionView;
  request: RequestCardView;
}

export class SubmitReviewCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: ReviewDto,
  ) {}
}

@CommandHandler(SubmitReviewCommand)
export class SubmitReviewHandler implements ICommandHandler<
  SubmitReviewCommand,
  SubmitReviewResult
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: SubmitReviewCommand): Promise<SubmitReviewResult> {
    assertRole(command.actorRole, PURCHASER_ROLES);
    if (!isUuid(command.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return this.prisma.$transaction(async (tx) => {
      const reference = await tx.purchaseRequest.findFirst({
        where: {
          id: command.requestId,
          deletedAt: null,
          purchaserId: command.actorId,
          event: { deletedAt: null },
        },
        select: { eventId: true },
      });
      if (reference === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const lockedEvents = await tx.$queryRaw<{ id: string; organizerId: string }[]>`
        SELECT id, "organizerId"
        FROM "Event"
        WHERE id = ${reference.eventId}::uuid AND "deletedAt" IS NULL
        FOR UPDATE
      `;
      const event = lockedEvents[0];
      if (event === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'COLLECTING' && locked.status !== 'REWORK') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      if (locked.eventStatus !== 'PLANNING' && locked.eventStatus !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.dto.version);

      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: {
          id: true,
          serial: true,
          title: true,
          round: true,
          deadline: true,
          budgetLimit: true,
        },
      });
      const { snapshot } = await buildSnapshot(tx, requestRow, command.dto.offerIds, {
        requireComplete: true,
      });

      const last = await tx.revision.findFirst({
        where: { requestId: locked.id },
        orderBy: { number: 'desc' },
        select: { number: true },
      });
      const number = (last?.number ?? 0) + 1;
      const revision = await tx.revision.create({
        data: {
          requestId: locked.id,
          number,
          authorId: command.actorId,
          snapshot: snapshot as unknown as Prisma.InputJsonValue,
          total: new Prisma.Decimal(snapshot.total),
        },
        select: REVISION_SELECT,
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: {
          status: 'REVIEW',
          revisionNo: number,
          version: { increment: 1 },
        },
        select: { version: true },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'review.submitted',
          changes: {
            from: locked.status,
            to: 'REVIEW',
            revisionId: revision.id,
            revisionNo: number,
            round: locked.round,
            total: snapshot.total,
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
            dedupKey: `review.submitted:${locked.id}:${number}`,
            type: 'review.submitted',
            text: `Заявка ${formatRequestNumber(requestRow.serial)} отправлена на согласование: смета №${number} на сумму ${snapshot.total} ₽`,
            path: `/requests/${locked.id}/review`,
          },
        ],
        tx,
      );

      return {
        revision: toRevisionView(revision),
        request: await loadRequestCardById(tx, locked.id),
      };
    });
  }
}
