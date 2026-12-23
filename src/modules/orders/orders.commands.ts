import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { runSerializableTransaction } from '../../common/transaction-retry.js';
import { isUuid } from '../../common/uuid.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  assertVersion,
  formatRequestNumber,
  lockAccessibleRequest,
} from '../requests/requests.views.js';
import type { CreateOrdersDto } from './dto/order.dto.js';
import { planOrdersFromSnapshot } from './orders.rules.js';
import { ORDER_SELECT, toOrderView, type OrderView } from './orders.views.js';

const PURCHASER_ROLES: readonly Role[] = ['PURCHASER'];

export interface CreateOrdersResult {
  orders: OrderView[];
  requestVersion: number;
  created: boolean;
}

export class CreateOrdersCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly requestId: string,
    public readonly dto: CreateOrdersDto,
  ) {}
}

@CommandHandler(CreateOrdersCommand)
export class CreateOrdersHandler implements ICommandHandler<
  CreateOrdersCommand,
  CreateOrdersResult
> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: CreateOrdersCommand): Promise<CreateOrdersResult> {
    assertRole(command.actorRole, PURCHASER_ROLES);
    if (!isUuid(command.requestId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const locked = await lockAccessibleRequest(
        tx,
        command.requestId,
        command.actorId,
        command.actorRole,
      );
      if (locked.status !== 'APPROVED' && locked.status !== 'ORDERED') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Заказы можно оформить только по утверждённой заявке',
        );
      }
      const requestRow = await tx.purchaseRequest.findUniqueOrThrow({
        where: { id: locked.id },
        select: {
          serial: true,
          revisionNo: true,
          version: true,
          eventId: true,
        },
      });
      if (requestRow.revisionNo !== command.dto.revisionNo) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Актуальная версия сметы изменилась');
      }
      const revision = await tx.revision.findUnique({
        where: {
          requestId_number: { requestId: locked.id, number: requestRow.revisionNo },
        },
        select: { id: true, number: true, total: true, snapshot: true },
      });
      if (revision === null) {
        throw new ApiError(409, 'INVALID_STATE', 'Утверждённая версия сметы не найдена');
      }

      const existing = await tx.purchaseOrder.findMany({
        where: { revisionId: revision.id },
        select: ORDER_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      if (existing.length > 0) {
        return {
          orders: existing.map(toOrderView),
          requestVersion: requestRow.version,
          created: false,
        };
      }
      if (locked.status !== 'APPROVED') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      if (locked.eventStatus !== 'PLANNING' && locked.eventStatus !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.dto.version);

      const plans = planOrdersFromSnapshot(revision.snapshot, revision.total);
      const offerIds = plans.flatMap((plan) => plan.lines.map((line) => line.offerId));
      const uniqueOfferIds = [...new Set(offerIds)];
      const offers = await tx.offer.findMany({
        where: { id: { in: uniqueOfferIds } },
        select: {
          id: true,
          invitation: { select: { requestId: true } },
        },
      });
      if (
        offers.length !== uniqueOfferIds.length ||
        offers.some((offer) => offer.invitation.requestId !== locked.id)
      ) {
        throw new ApiError(409, 'INVALID_STATE', 'Предложения из снимка не относятся к заявке');
      }
      const event = await tx.event.findUniqueOrThrow({
        where: { id: requestRow.eventId },
        select: { location: true, organizerId: true },
      });

      for (const plan of plans) {
        await tx.purchaseOrder.create({
          data: {
            revisionId: revision.id,
            supplierId: plan.supplierId,
            pickup: plan.pickup,
            destination: event.location,
            delivery: plan.delivery,
            total: plan.total,
            lines: {
              create: plan.lines.map((line) => ({
                offerId: line.offerId,
                name: line.name,
                unitCode: line.unitCode,
                quantity: line.quantity,
                price: line.price,
                subtotal: line.subtotal,
              })),
            },
          },
          select: { id: true },
        });
      }

      const created = await tx.purchaseOrder.findMany({
        where: { revisionId: revision.id },
        select: ORDER_SELECT,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const updated = await tx.purchaseRequest.update({
        where: { id: locked.id },
        data: { status: 'ORDERED', version: { increment: 1 } },
        select: { version: true },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseRequest',
          entityId: locked.id,
          action: 'orders.created',
          changes: {
            from: locked.status,
            to: 'ORDERED',
            revisionId: revision.id,
            revisionNo: revision.number,
            ordersCount: created.length,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );

      const suppliers = await tx.supplier.findMany({
        where: { id: { in: plans.map((plan) => plan.supplierId) } },
        select: { id: true, userId: true },
      });
      const supplierUserBySupplier = new Map(
        suppliers.map((supplier) => [supplier.id, supplier.userId]),
      );
      const entries = [
        {
          userId: event.organizerId,
          dedupKey: `order.created:${locked.id}:${updated.version}`,
          type: 'order.created',
          text: `Созданы заказы по заявке ${formatRequestNumber(requestRow.serial)}`,
          path: `/requests/${locked.id}`,
        },
        ...created.flatMap((order) => {
          const userId = supplierUserBySupplier.get(order.supplierId);
          if (userId === undefined) {
            return [];
          }
          return [
            {
              userId,
              dedupKey: `order.created:${order.id}:${order.version}`,
              type: 'order.created',
              text: `Оформлен заказ по заявке ${formatRequestNumber(requestRow.serial)} на сумму ${order.total.toFixed(2)} ₽`,
              path: '/orders',
            },
          ];
        }),
      ];
      await this.notifications.createMany(entries, tx);

      return {
        orders: created.map(toOrderView),
        requestVersion: updated.version,
        created: true,
      };
    });
  }
}
