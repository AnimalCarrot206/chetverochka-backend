import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import type { OrderStatus, ParcelStatus, Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { runSerializableTransaction } from '../../common/transaction-retry.js';
import { isUuid } from '../../common/uuid.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  ORDER_SELECT,
  toCourierOrderView,
  toOrderView,
  type CourierOrderView,
  type OrderView,
} from '../orders/orders.views.js';
import { assertVersion, lockRequest } from '../requests/requests.views.js';
import {
  computeOrderStatusFromParcels,
  computeRequestStatusFromOrders,
  validateParcelAllocation,
} from './deliveries.rules.js';
import { PARCEL_SELECT, toParcelView, type ParcelView } from './deliveries.views.js';
import type { PackOrderDto, ReadyOrderDto, VersionDto } from './dto/delivery.dto.js';

interface LockedOrderRow {
  id: string;
  status: OrderStatus;
  version: number;
  courierId: string | null;
  supplierId: string;
  supplierUserId: string;
  pickup: string;
  destination: string;
}

interface LockedParcelRow {
  id: string;
  orderId: string;
  number: number;
  status: ParcelStatus;
  version: number;
}

async function resolveOrderRequestId(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<string | undefined> {
  const ref = await tx.purchaseOrder.findUnique({
    where: { id: orderId },
    select: { revision: { select: { requestId: true } } },
  });
  return ref?.revision.requestId;
}

async function lockOrderForUpdate(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<LockedOrderRow | undefined> {
  const rows = await tx.$queryRaw<LockedOrderRow[]>`
    SELECT o.id, o.status, o.version, o."courierId", o."supplierId",
      s."userId" AS "supplierUserId", o.pickup, o.destination
    FROM "PurchaseOrder" o
    JOIN "Supplier" s ON s.id = o."supplierId"
    WHERE o.id = ${orderId}::uuid
    FOR UPDATE OF o
  `;
  return rows[0];
}

async function lockParcelForUpdate(
  tx: Prisma.TransactionClient,
  parcelId: string,
): Promise<LockedParcelRow | undefined> {
  const rows = await tx.$queryRaw<LockedParcelRow[]>`
    SELECT id, "orderId", number, status, version
    FROM "Parcel"
    WHERE id = ${parcelId}::uuid
    FOR UPDATE
  `;
  return rows[0];
}

async function lockAccessibleOrder(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<{
  order: LockedOrderRow;
  request: NonNullable<Awaited<ReturnType<typeof lockRequest>>>;
}> {
  const requestId = await resolveOrderRequestId(tx, orderId);
  if (requestId === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const request = await lockRequest(tx, requestId);
  if (request?.eventDeletedAt !== null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const order = await lockOrderForUpdate(tx, orderId);
  if (order === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return { order, request };
}

async function orderMeta(
  tx: Prisma.TransactionClient,
  orderId: string,
): Promise<{
  pickup: string;
  destination: string;
  serial: number;
  purchaserId: string | null;
  supplierUserId: string;
}> {
  const row = await tx.purchaseOrder.findUniqueOrThrow({
    where: { id: orderId },
    select: {
      pickup: true,
      destination: true,
      supplier: { select: { userId: true } },
      revision: {
        select: {
          requestId: true,
          request: { select: { serial: true, purchaserId: true } },
        },
      },
    },
  });
  return {
    pickup: row.pickup,
    destination: row.destination,
    serial: row.revision.request.serial,
    purchaserId: row.revision.request.purchaserId,
    supplierUserId: row.supplier.userId,
  };
}

export class PackOrderCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly orderId: string,
    public readonly dto: PackOrderDto,
  ) {}
}

@CommandHandler(PackOrderCommand)
export class PackOrderHandler implements ICommandHandler<PackOrderCommand, OrderView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: PackOrderCommand): Promise<OrderView> {
    assertRole(command.actorRole, ['SUPPLIER']);
    if (!isUuid(command.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { order, request } = await lockAccessibleOrder(tx, command.orderId);
      if (order.supplierUserId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (order.status !== 'PAID') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Начать сборку можно только для оплаченного заказа',
        );
      }
      assertVersion(order.version, command.dto.version);
      const updated = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { status: 'PACKING', version: { increment: 1 } },
        select: ORDER_SELECT,
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseOrder',
          entityId: order.id,
          action: 'order.packing',
          changes: {
            from: order.status,
            to: 'PACKING',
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
              dedupKey: `order.packing:${order.id}:${updated.version}`,
              type: 'order.packing',
              text: 'Поставщик начал сборку заказа',
              path: `/orders/${order.id}`,
            },
          ],
          tx,
        );
      }
      return toOrderView(updated);
    });
  }
}

export interface ReadyOrderResult {
  order: OrderView;
  parcels: ParcelView[];
}

export class ReadyOrderCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly orderId: string,
    public readonly dto: ReadyOrderDto,
  ) {}
}

@CommandHandler(ReadyOrderCommand)
export class ReadyOrderHandler implements ICommandHandler<ReadyOrderCommand, ReadyOrderResult> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ReadyOrderCommand): Promise<ReadyOrderResult> {
    assertRole(command.actorRole, ['SUPPLIER']);
    if (!isUuid(command.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { order } = await lockAccessibleOrder(tx, command.orderId);
      if (order.supplierUserId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (order.status !== 'PACKING') {
        throw new ApiError(409, 'INVALID_STATE', 'Отправить готовность можно только из сборки');
      }
      assertVersion(order.version, command.dto.version);
      const existingParcels = await tx.parcel.count({ where: { orderId: order.id } });
      if (existingParcels > 0) {
        throw new ApiError(409, 'INVALID_STATE', 'Посылки уже созданы');
      }
      const orderLines = await tx.orderLine.findMany({
        where: { orderId: order.id },
        select: { id: true, quantity: true },
      });
      const parcels = validateParcelAllocation(orderLines, command.dto.parcels);

      for (let index = 0; index < parcels.length; index += 1) {
        const parcel = parcels[index];
        if (parcel === undefined) continue;
        await tx.parcel.create({
          data: {
            orderId: order.id,
            number: index + 1,
            status: 'PREPARED',
            lines: {
              create: parcel.lines.map((line) => ({
                orderLineId: line.orderLineId,
                quantity: line.quantity,
              })),
            },
          },
        });
      }

      const updated = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { status: 'READY', version: { increment: 1 } },
        select: ORDER_SELECT,
      });
      const createdParcels = await tx.parcel.findMany({
        where: { orderId: order.id },
        select: PARCEL_SELECT,
        orderBy: { number: 'asc' },
      });

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseOrder',
          entityId: order.id,
          action: 'order.ready',
          changes: {
            from: order.status,
            to: 'READY',
            parcelsCount: createdParcels.length,
            parcelIds: createdParcels.map((parcel) => parcel.id),
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );

      const couriers = await tx.user.findMany({
        where: { role: 'COURIER', status: 'ACTIVE', deletedAt: null },
        select: { id: true },
      });
      const dedupKey = `order.ready:${order.id}:${updated.version}`;
      await this.notifications.createMany(
        couriers.map((courier) => ({
          userId: courier.id,
          dedupKey,
          type: 'order.ready',
          text: `Доступен заказ на доставку: ${order.pickup} → ${order.destination}`,
          path: '/orders/free',
        })),
        tx,
      );

      return {
        order: toOrderView(updated),
        parcels: createdParcels.map(toParcelView),
      };
    });
  }
}

export class ClaimOrderCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly orderId: string,
    public readonly dto: VersionDto,
  ) {}
}

@CommandHandler(ClaimOrderCommand)
export class ClaimOrderHandler implements ICommandHandler<ClaimOrderCommand, CourierOrderView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ClaimOrderCommand): Promise<CourierOrderView> {
    assertRole(command.actorRole, ['COURIER']);
    if (!isUuid(command.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const updated = await tx.$queryRaw<{ id: string }[]>`
        UPDATE "PurchaseOrder" o
        SET "courierId" = ${command.actorId}::uuid,
            version = o.version + 1,
            "updatedAt" = now()
        WHERE o.id = ${command.orderId}::uuid
          AND o.status = 'READY'
          AND o."courierId" IS NULL
          AND o.version = ${command.dto.version}
          AND EXISTS (
            SELECT 1 FROM "Revision" rev
            JOIN "PurchaseRequest" r ON r.id = rev."requestId"
            JOIN "Event" e ON e.id = r."eventId"
            WHERE rev.id = o."revisionId"
              AND r."deletedAt" IS NULL
              AND e."deletedAt" IS NULL
          )
        RETURNING o.id
      `;
      if (updated.length === 0) {
        const existing = await tx.$queryRaw<
          { status: OrderStatus; courierId: string | null; version: number }[]
        >`
          SELECT o.status, o."courierId", o.version
          FROM "PurchaseOrder" o
          JOIN "Revision" rev ON rev.id = o."revisionId"
          JOIN "PurchaseRequest" r ON r.id = rev."requestId"
          JOIN "Event" e ON e.id = r."eventId"
          WHERE o.id = ${command.orderId}::uuid
            AND r."deletedAt" IS NULL
            AND e."deletedAt" IS NULL
        `;
        const current = existing[0];
        if (current === undefined) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        if (current.courierId !== null) {
          throw new ApiError(409, 'ALREADY_CLAIMED', 'Заказ уже назначен другому курьеру');
        }
        if (current.status !== 'READY') {
          throw new ApiError(409, 'INVALID_STATE', 'Заказ нельзя взять в текущем статусе');
        }
        throw new ApiError(409, 'VERSION_CONFLICT');
      }

      const row = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: command.orderId },
        select: ORDER_SELECT,
      });
      const meta = await orderMeta(tx, command.orderId);
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseOrder',
          entityId: command.orderId,
          action: 'order.claimed',
          changes: {
            courierId: command.actorId,
            version: row.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      const dedupKey = `order.claimed:${command.orderId}:${row.version}`;
      const entries = [
        {
          userId: meta.supplierUserId,
          dedupKey,
          type: 'order.claimed',
          text: 'Курьер назначен на заказ',
          path: `/orders/${command.orderId}`,
        },
      ];
      if (meta.purchaserId !== null) {
        entries.push({
          userId: meta.purchaserId,
          dedupKey,
          type: 'order.claimed',
          text: 'Курьер назначен на заказ',
          path: `/orders/${command.orderId}`,
        });
      }
      await this.notifications.createMany(entries, tx);
      return toCourierOrderView(row);
    });
  }
}

export class ReleaseOrderCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly orderId: string,
    public readonly dto: VersionDto,
  ) {}
}

@CommandHandler(ReleaseOrderCommand)
export class ReleaseOrderHandler implements ICommandHandler<ReleaseOrderCommand, { ok: true }> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ReleaseOrderCommand): Promise<{ ok: true }> {
    assertRole(command.actorRole, ['COURIER']);
    if (!isUuid(command.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { order } = await lockAccessibleOrder(tx, command.orderId);
      if (order.courierId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (order.status !== 'READY') {
        throw new ApiError(409, 'INVALID_STATE', 'Вернуть заказ можно только до начала доставки');
      }
      const parcels = await tx.parcel.findMany({
        where: { orderId: order.id },
        select: { status: true, pickedAt: true },
      });
      if (parcels.some((parcel) => parcel.status !== 'PREPARED' || parcel.pickedAt !== null)) {
        throw new ApiError(409, 'INVALID_STATE', 'Заказ нельзя вернуть после первого забора');
      }
      assertVersion(order.version, command.dto.version);
      const updated = await tx.purchaseOrder.update({
        where: { id: order.id },
        data: { courierId: null, version: { increment: 1 } },
        select: { version: true },
      });
      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'PurchaseOrder',
          entityId: order.id,
          action: 'order.released',
          changes: {
            courierId: null,
            previousCourierId: command.actorId,
            version: updated.version,
          },
          traceId: command.traceId,
        },
        tx,
      );
      const meta = await orderMeta(tx, order.id);
      await this.notifications.createMany(
        [
          {
            userId: meta.supplierUserId,
            dedupKey: `order.released:${order.id}:${updated.version}`,
            type: 'order.released',
            text: 'Курьер вернул заказ в очередь',
            path: `/orders/${order.id}`,
          },
        ],
        tx,
      );
      return { ok: true as const };
    });
  }
}

export class PickupParcelCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly parcelId: string,
    public readonly dto: VersionDto,
  ) {}
}

@CommandHandler(PickupParcelCommand)
export class PickupParcelHandler implements ICommandHandler<PickupParcelCommand, ParcelView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: PickupParcelCommand): Promise<ParcelView> {
    assertRole(command.actorRole, ['COURIER']);
    if (!isUuid(command.parcelId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const parcelRef = await tx.parcel.findUnique({
        where: { id: command.parcelId },
        select: { orderId: true },
      });
      if (parcelRef === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const requestId = await resolveOrderRequestId(tx, parcelRef.orderId);
      if (requestId === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const request = await lockRequest(tx, requestId);
      if (request?.eventDeletedAt !== null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const order = await lockOrderForUpdate(tx, parcelRef.orderId);
      if (order?.courierId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const parcel = await lockParcelForUpdate(tx, command.parcelId);
      if (parcel?.orderId !== order.id) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (order.status !== 'READY' && order.status !== 'IN_DELIVERY') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      if (parcel.status !== 'PREPARED') {
        throw new ApiError(409, 'INVALID_STATE', 'Посылка уже забрана или недоступна для забора');
      }
      assertVersion(parcel.version, command.dto.version);

      const pickedAt = new Date();
      const updatedParcel = await tx.parcel.update({
        where: { id: parcel.id },
        data: { status: 'PICKED_UP', pickedAt, version: { increment: 1 } },
        select: PARCEL_SELECT,
      });

      const orderParcels = await tx.parcel.findMany({
        where: { orderId: order.id },
        select: { status: true },
      });
      const nextOrderStatus = computeOrderStatusFromParcels(
        orderParcels.map((item) => item.status),
      );
      let orderVersion = order.version;
      if (nextOrderStatus !== order.status) {
        const updatedOrder = await tx.purchaseOrder.update({
          where: { id: order.id },
          data: { status: nextOrderStatus, version: { increment: 1 } },
          select: { version: true },
        });
        orderVersion = updatedOrder.version;
      }

      const requestOrders = await tx.purchaseOrder.findMany({
        where: { revision: { requestId: request.id } },
        select: { parcels: { select: { status: true } } },
      });
      const nextRequestStatus = computeRequestStatusFromOrders(
        requestOrders.map((item) => ({
          statuses: item.parcels.map((p) => p.status),
        })),
      );
      let requestVersion = request.version;
      if (nextRequestStatus !== request.status) {
        const updatedRequest = await tx.purchaseRequest.update({
          where: { id: request.id },
          data: { status: nextRequestStatus, version: { increment: 1 } },
          select: { version: true },
        });
        requestVersion = updatedRequest.version;
      }

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'Parcel',
          entityId: parcel.id,
          action: 'parcel.picked_up',
          changes: {
            from: parcel.status,
            to: 'PICKED_UP',
            orderId: order.id,
            parcelVersion: updatedParcel.version,
            orderStatus: nextOrderStatus,
            orderVersion,
            requestStatus: nextRequestStatus,
            requestVersion,
          },
          traceId: command.traceId,
        },
        tx,
      );

      const meta = await orderMeta(tx, order.id);
      const dedupKey = `parcel.picked_up:${parcel.id}:${updatedParcel.version}`;
      const entries = [
        {
          userId: meta.supplierUserId,
          dedupKey,
          type: 'parcel.picked_up',
          text: `Курьер забрал посылку №${parcel.number}`,
          path: `/orders/${order.id}`,
        },
      ];
      if (meta.purchaserId !== null) {
        entries.push({
          userId: meta.purchaserId,
          dedupKey,
          type: 'parcel.picked_up',
          text: `Курьер забрал посылку №${parcel.number}`,
          path: `/orders/${order.id}`,
        });
      }
      await this.notifications.createMany(entries, tx);

      return toParcelView(updatedParcel);
    });
  }
}
