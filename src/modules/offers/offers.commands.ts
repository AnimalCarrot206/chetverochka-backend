import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import { type Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  assertVersion,
  formatRequestNumber,
  lockAccessibleRequest,
  normalizeNullableText,
} from '../requests/requests.views.js';
import {
  CreateInvitationsDto,
  DeclineInvitationDto,
  RespondInvitationDto,
} from './dto/invitation.dto.js';
import {
  assertExpiresAtValid,
  assertSupplyAtValid,
  expiryError,
  isExpired,
  parseIsoDate,
  parseMoneyAmount,
  parseOfferLines,
} from './offers.rules.js';
import {
  INVITATION_SELECT,
  buildInvitationViews,
  findSupplierIdByUser,
  loadInvitationView,
  lockSupplierInvitation,
  type InvitationView,
} from './offers.views.js';

const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];
const SUPPLIER_ROLES: readonly Role[] = ['SUPPLIER'];

export interface CreateInvitationsResult {
  requestVersion: number;
  invitations: InvitationView[];
}

export class CreateInvitationsCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: CreateInvitationsDto,
  ) {}
}

@CommandHandler(CreateInvitationsCommand)
export class CreateInvitationsHandler implements ICommandHandler<
  CreateInvitationsCommand,
  CreateInvitationsResult
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: CreateInvitationsCommand): Promise<CreateInvitationsResult> {
    assertRole(command.actorRole, PURCHASER_ROLES);
    const { dto } = command;
    const expiresAt = parseIsoDate(dto.expiresAt, 'expiresAt');
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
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
      assertVersion(locked.version, dto.version);

      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: { deadline: true, title: true, serial: true },
      });
      assertExpiresAtValid(expiresAt, now, requestRow.deadline);

      const itemCount = await tx.item.count({
        where: { requestId: locked.id, deletedAt: null },
      });
      if (itemCount === 0) {
        throw new ApiError(409, 'INVALID_STATE', 'В заявке должна быть хотя бы одна позиция');
      }

      const suppliers = await tx.supplier.findMany({
        where: {
          id: { in: dto.supplierIds },
          user: { status: 'ACTIVE', deletedAt: null, role: 'SUPPLIER' },
        },
        select: { id: true, userId: true },
      });
      if (suppliers.length !== dto.supplierIds.length) {
        const found = new Set(suppliers.map((supplier) => supplier.id));
        const invalid = dto.supplierIds.filter((id) => !found.has(id));
        throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
          details: {
            fields: [
              {
                field: 'supplierIds',
                reason: 'Можно пригласить только активных поставщиков',
                invalid,
              },
            ],
          },
        });
      }

      const alreadyInvited = await tx.invitation.findFirst({
        where: {
          requestId: locked.id,
          round: locked.round,
          supplierId: { in: dto.supplierIds },
        },
        select: { supplierId: true },
      });
      if (alreadyInvited !== null) {
        throw new ApiError(409, 'INVALID_STATE', 'Поставщик уже приглашён в текущем раунде', {
          details: { supplierId: alreadyInvited.supplierId },
        });
      }

      const fromStatus = locked.status;
      if (locked.status === 'REWORK') {
        await tx.invitation.updateMany({
          where: { requestId: locked.id, round: { not: locked.round }, status: 'SENT' },
          data: { status: 'EXPIRED', version: { increment: 1 } },
        });
      }
      const updatedRequest = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: {
          ...(locked.status === 'REWORK' ? { status: 'COLLECTING' as const } : {}),
          version: { increment: 1 },
        },
        select: { version: true },
      });

      const createdIds: string[] = [];
      const supplierByUserId = new Map(suppliers.map((supplier) => [supplier.id, supplier.userId]));
      for (const supplierId of dto.supplierIds) {
        const created = await tx.invitation.create({
          data: {
            requestId: locked.id,
            supplierId,
            round: locked.round,
            expiresAt,
            status: 'SENT',
          },
          select: { id: true },
        });
        createdIds.push(created.id);
      }

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'invitations.sent',
          changes: {
            ...(locked.status === 'REWORK' ? { from: fromStatus, to: 'COLLECTING' } : {}),
            round: locked.round,
            count: createdIds.length,
            supplierIds: dto.supplierIds,
            expiresAt: expiresAt.toISOString(),
            version: updatedRequest.version,
          },
          traceId: command.traceId,
        },
        tx,
      );

      await this.notifications.createMany(
        dto.supplierIds.flatMap((supplierId) => {
          const userId = supplierByUserId.get(supplierId);
          if (userId === undefined) {
            return [];
          }
          return [
            {
              userId,
              dedupKey: `invitation.received:${locked.id}:${locked.round}:${supplierId}`,
              type: 'invitation.received',
              text: `Приглашение по заявке ${formatRequestNumber(requestRow.serial)}: ${requestRow.title}`,
              path: `/invitations`,
            },
          ];
        }),
        tx,
      );

      const rows = await tx.invitation.findMany({
        where: { id: { in: createdIds } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: INVITATION_SELECT,
      });
      const invitations = await buildInvitationViews(tx, rows);
      return { requestVersion: updatedRequest.version, invitations };
    });
  }
}

export class RespondInvitationCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly invitationId: string,
    public readonly dto: RespondInvitationDto,
  ) {}
}

type InvitationActionResult = { expired: true } | { expired: false; view: InvitationView };

@CommandHandler(RespondInvitationCommand)
export class RespondInvitationHandler implements ICommandHandler<
  RespondInvitationCommand,
  InvitationView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: RespondInvitationCommand): Promise<InvitationView> {
    assertRole(command.actorRole, SUPPLIER_ROLES);
    const { dto } = command;
    const supplyAt = parseIsoDate(dto.supplyAt, 'supplyAt');
    const delivery = parseMoneyAmount(dto.delivery, 'delivery', { allowZero: true });

    const outcome = await this.prisma.$transaction<InvitationActionResult>(async (tx) => {
      const supplierId = await findSupplierIdByUser(tx, command.actorId);
      const { invitation, request } = await lockSupplierInvitation(
        tx,
        command.invitationId,
        supplierId,
      );
      const now = new Date();

      if (
        invitation.status === 'EXPIRED' ||
        (invitation.status === 'SENT' && isExpired(invitation.expiresAt, now))
      ) {
        if (invitation.status === 'SENT') {
          await tx.invitation.update({
            where: { id: invitation.id },
            data: { status: 'EXPIRED', version: { increment: 1 } },
          });
        }
        return { expired: true };
      }
      if (invitation.status !== 'SENT') {
        throw new ApiError(409, 'INVALID_STATE', 'Ответ на приглашение уже дан');
      }
      assertVersion(invitation.version, dto.version);
      if (request.status !== 'COLLECTING' || request.round !== invitation.round) {
        throw new ApiError(409, 'INVALID_STATE');
      }

      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: request.id },
        select: { deadline: true, serial: true },
      });
      assertSupplyAtValid(supplyAt, now, requestRow.deadline);

      const items = await tx.item.findMany({
        where: { requestId: request.id, deletedAt: null },
        select: { id: true },
      });
      const parsedLines = parseOfferLines(dto.lines, new Set(items.map((item) => item.id)));

      await tx.offer.createMany({
        data: parsedLines.map((line) => ({
          invitationId: invitation.id,
          itemId: line.itemId,
          price: line.price,
        })),
      });
      const updated = await tx.invitation.update({
        where: { id: invitation.id },
        data: {
          status: 'ANSWERED',
          delivery,
          supplyAt,
          terms: normalizeNullableText(dto.terms),
          version: { increment: 1 },
        },
        select: { version: true },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: request.id,
          action: 'invitation.answered',
          changes: {
            invitationId: invitation.id,
            supplierId,
            offerCount: parsedLines.length,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );

      if (request.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: request.purchaserId,
              dedupKey: `invitation.answered:${invitation.id}:${updated.version}`,
              type: 'invitation.answered',
              text: `Получен ответ поставщика по заявке ${formatRequestNumber(requestRow.serial)}`,
              path: `/requests/${request.id}`,
            },
          ],
          tx,
        );
      }

      return { expired: false, view: await loadInvitationView(tx, invitation.id) };
    });

    if (outcome.expired) {
      throw expiryError();
    }
    return outcome.view;
  }
}

export class DeclineInvitationCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly invitationId: string,
    public readonly dto: DeclineInvitationDto,
  ) {}
}

@CommandHandler(DeclineInvitationCommand)
export class DeclineInvitationHandler implements ICommandHandler<
  DeclineInvitationCommand,
  InvitationView
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: DeclineInvitationCommand): Promise<InvitationView> {
    assertRole(command.actorRole, SUPPLIER_ROLES);
    const { dto } = command;
    const reason = normalizeNullableText(dto.reason);

    const outcome = await this.prisma.$transaction<InvitationActionResult>(async (tx) => {
      const supplierId = await findSupplierIdByUser(tx, command.actorId);
      const { invitation, request } = await lockSupplierInvitation(
        tx,
        command.invitationId,
        supplierId,
      );
      const now = new Date();

      if (
        invitation.status === 'EXPIRED' ||
        (invitation.status === 'SENT' && isExpired(invitation.expiresAt, now))
      ) {
        if (invitation.status === 'SENT') {
          await tx.invitation.update({
            where: { id: invitation.id },
            data: { status: 'EXPIRED', version: { increment: 1 } },
          });
        }
        return { expired: true };
      }
      if (invitation.status !== 'SENT') {
        throw new ApiError(409, 'INVALID_STATE', 'Ответ на приглашение уже дан');
      }
      assertVersion(invitation.version, dto.version);
      if (request.status !== 'COLLECTING' || request.round !== invitation.round) {
        throw new ApiError(409, 'INVALID_STATE');
      }

      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: request.id },
        select: { serial: true },
      });
      const updated = await tx.invitation.update({
        where: { id: invitation.id },
        data: { status: 'DECLINED', version: { increment: 1 } },
        select: { version: true },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: request.id,
          action: 'invitation.declined',
          changes: {
            invitationId: invitation.id,
            supplierId,
            ...(reason === null ? {} : { reason }),
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );

      if (request.purchaserId !== null) {
        await this.notifications.createMany(
          [
            {
              userId: request.purchaserId,
              dedupKey: `invitation.declined:${invitation.id}:${updated.version}`,
              type: 'invitation.declined',
              text: `Поставщик отказался от участия по заявке ${formatRequestNumber(requestRow.serial)}`,
              path: `/requests/${request.id}`,
            },
          ],
          tx,
        );
      }

      return { expired: false, view: await loadInvitationView(tx, invitation.id) };
    });

    if (outcome.expired) {
      throw expiryError();
    }
    return outcome.view;
  }
}
