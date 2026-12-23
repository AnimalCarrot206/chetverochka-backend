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
import type {
  CreateIssueDto,
  PackOrderDto,
  ReadyOrderDto,
  ResolveIssueDto,
  VersionDto,
} from './dto/delivery.dto.js';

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

interface LockedParcelContext {
  request: NonNullable<Awaited<ReturnType<typeof lockRequest>>>;
  order: LockedOrderRow;
  parcel: LockedParcelRow;
}

async function lockParcelContext(
  tx: Prisma.TransactionClient,
  parcelId: string,
): Promise<LockedParcelContext> {
  const parcelRef = await tx.parcel.findUnique({
    where: { id: parcelId },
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
  if (order === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const parcel = await lockParcelForUpdate(tx, parcelId);
  if (parcel === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  if (parcel.orderId !== order.id) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return { request, order, parcel };
}

function assertRequestMutable(request: NonNullable<Awaited<ReturnType<typeof lockRequest>>>): void {
  if (request.status === 'ARCHIVED' || request.status === 'CANCELLED') {
    throw new ApiError(409, 'INVALID_STATE', 'Заявка закрыта для изменений');
  }
}

async function recalculateStatuses(
  tx: Prisma.TransactionClient,
  request: { id: string; status: string; version: number },
  order: { id: string; status: OrderStatus; version: number },
): Promise<{
  nextOrderStatus: ReturnType<typeof computeOrderStatusFromParcels>;
  orderVersion: number;
  nextRequestStatus: ReturnType<typeof computeRequestStatusFromOrders>;
  requestVersion: number;
}> {
  const orderParcels = await tx.parcel.findMany({
    where: { orderId: order.id },
    select: { status: true },
  });
  const nextOrderStatus = computeOrderStatusFromParcels(orderParcels.map((item) => item.status));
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
    requestOrders.map((item) => ({ statuses: item.parcels.map((parcel) => parcel.status) })),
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

  return { nextOrderStatus, orderVersion, nextRequestStatus, requestVersion };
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
      if (request === undefined || request.eventDeletedAt !== null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const order = await lockOrderForUpdate(tx, parcelRef.orderId);
      if (order?.courierId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertRequestMutable(request);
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

export class DeliverParcelCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly parcelId: string,
    public readonly dto: VersionDto,
  ) {}
}

@CommandHandler(DeliverParcelCommand)
export class DeliverParcelHandler implements ICommandHandler<DeliverParcelCommand, ParcelView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: DeliverParcelCommand): Promise<ParcelView> {
    assertRole(command.actorRole, ['COURIER']);
    if (!isUuid(command.parcelId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { request, order, parcel } = await lockParcelContext(tx, command.parcelId);
      if (order.courierId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertRequestMutable(request);
      if (parcel.status !== 'PICKED_UP') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Отметить доставку можно только для забранной посылки',
        );
      }
      assertVersion(parcel.version, command.dto.version);

      const updatedParcel = await tx.parcel.update({
        where: { id: parcel.id },
        data: { status: 'DELIVERED', deliveredAt: new Date(), version: { increment: 1 } },
        select: PARCEL_SELECT,
      });
      const statuses = await recalculateStatuses(tx, request, order);

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'Parcel',
          entityId: parcel.id,
          action: 'parcel.delivered',
          changes: {
            from: parcel.status,
            to: 'DELIVERED',
            orderId: order.id,
            parcelVersion: updatedParcel.version,
            orderStatus: statuses.nextOrderStatus,
            orderVersion: statuses.orderVersion,
            requestStatus: statuses.nextRequestStatus,
            requestVersion: statuses.requestVersion,
          },
          traceId: command.traceId,
        },
        tx,
      );

      await this.notifications.createMany(
        [
          {
            userId: request.organizerId,
            dedupKey: `parcel.delivered:${parcel.id}:${updatedParcel.version}`,
            type: 'parcel.delivered',
            text: `Посылка №${parcel.number} доставлена`,
            path: `/orders/${order.id}`,
          },
        ],
        tx,
      );

      return toParcelView(updatedParcel);
    });
  }
}

export class AcceptParcelCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly parcelId: string,
    public readonly dto: VersionDto,
  ) {}
}

@CommandHandler(AcceptParcelCommand)
export class AcceptParcelHandler implements ICommandHandler<AcceptParcelCommand, ParcelView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: AcceptParcelCommand): Promise<ParcelView> {
    assertRole(command.actorRole, ['ORGANIZER']);
    if (!isUuid(command.parcelId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { request, order, parcel } = await lockParcelContext(tx, command.parcelId);
      if (request.organizerId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertRequestMutable(request);
      if (parcel.status !== 'DELIVERED') {
        throw new ApiError(409, 'INVALID_STATE', 'Принять можно только доставленную посылку');
      }
      assertVersion(parcel.version, command.dto.version);

      const updatedParcel = await tx.parcel.update({
        where: { id: parcel.id },
        data: {
          status: 'ACCEPTED',
          acceptedAt: new Date(),
          acceptedById: command.actorId,
          version: { increment: 1 },
        },
        select: PARCEL_SELECT,
      });
      const statuses = await recalculateStatuses(tx, request, order);

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'Parcel',
          entityId: parcel.id,
          action: 'parcel.accepted',
          changes: {
            from: parcel.status,
            to: 'ACCEPTED',
            orderId: order.id,
            parcelVersion: updatedParcel.version,
            orderStatus: statuses.nextOrderStatus,
            orderVersion: statuses.orderVersion,
            requestStatus: statuses.nextRequestStatus,
            requestVersion: statuses.requestVersion,
          },
          traceId: command.traceId,
        },
        tx,
      );

      if (statuses.nextOrderStatus === 'ACCEPTED' && order.status !== 'ACCEPTED') {
        const dedupKey = `order.accepted:${order.id}:${statuses.orderVersion}`;
        const entries = [
          {
            userId: order.supplierUserId,
            dedupKey,
            type: 'order.accepted',
            text: 'Все посылки заказа приняты организатором',
            path: `/orders/${order.id}`,
          },
        ];
        if (request.purchaserId !== null) {
          entries.push({
            userId: request.purchaserId,
            dedupKey,
            type: 'order.accepted',
            text: 'Все посылки заказа приняты организатором',
            path: `/orders/${order.id}`,
          });
        }
        await this.notifications.createMany(entries, tx);
      }

      return toParcelView(updatedParcel);
    });
  }
}

export class CreateIssueCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly parcelId: string,
    public readonly dto: CreateIssueDto,
  ) {}
}

@CommandHandler(CreateIssueCommand)
export class CreateIssueHandler implements ICommandHandler<CreateIssueCommand, ParcelView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: CreateIssueCommand): Promise<ParcelView> {
    assertRole(command.actorRole, ['ORGANIZER']);
    if (!isUuid(command.parcelId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    if (command.dto.comment.length === 0) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Укажите комментарий к проблеме', {
        details: { fields: [{ field: 'comment', reason: 'Комментарий обязателен' }] },
      });
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const { request, order, parcel } = await lockParcelContext(tx, command.parcelId);
      if (request.organizerId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertRequestMutable(request);
      if (parcel.status !== 'DELIVERED') {
        throw new ApiError(
          409,
          'INVALID_STATE',
          'Проблему можно открыть только по доставленной посылке',
        );
      }
      assertVersion(parcel.version, command.dto.version);
      const openIssue = await tx.issue.findFirst({
        where: { parcelId: parcel.id, resolvedAt: null },
        select: { id: true },
      });
      if (openIssue !== null) {
        throw new ApiError(409, 'INVALID_STATE', 'По посылке уже есть открытая проблема');
      }

      const issue = await tx.issue.create({
        data: {
          parcelId: parcel.id,
          actorId: command.actorId,
          kind: command.dto.kind,
          comment: command.dto.comment,
        },
        select: { id: true },
      });
      const updatedParcel = await tx.parcel.update({
        where: { id: parcel.id },
        data: { status: 'ISSUE', version: { increment: 1 } },
        select: PARCEL_SELECT,
      });
      const statuses = await recalculateStatuses(tx, request, order);

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'Issue',
          entityId: issue.id,
          action: 'parcel.issue',
          changes: {
            parcelId: parcel.id,
            orderId: order.id,
            kind: command.dto.kind,
            from: parcel.status,
            to: 'ISSUE',
            parcelVersion: updatedParcel.version,
            orderStatus: statuses.nextOrderStatus,
            orderVersion: statuses.orderVersion,
            requestStatus: statuses.nextRequestStatus,
            requestVersion: statuses.requestVersion,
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
              dedupKey: `parcel.issue:${issue.id}:${updatedParcel.version}`,
              type: 'parcel.issue',
              text: `Проблема с посылкой №${parcel.number}: требуется урегулирование`,
              path: `/orders/${order.id}`,
            },
          ],
          tx,
        );
      }

      return toParcelView(updatedParcel);
    });
  }
}

export class ResolveIssueCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly issueId: string,
    public readonly dto: ResolveIssueDto,
  ) {}
}

@CommandHandler(ResolveIssueCommand)
export class ResolveIssueHandler implements ICommandHandler<ResolveIssueCommand, ParcelView> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: ResolveIssueCommand): Promise<ParcelView> {
    assertRole(command.actorRole, ['PURCHASER']);
    if (!isUuid(command.issueId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    if (command.dto.resolution.length === 0) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Опишите урегулирование проблемы', {
        details: { fields: [{ field: 'resolution', reason: 'Описание обязательно' }] },
      });
    }
    return runSerializableTransaction(this.prisma, async (tx) => {
      const issueRef = await tx.issue.findUnique({
        where: { id: command.issueId },
        select: { parcelId: true },
      });
      if (issueRef === null) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      const { request, order, parcel } = await lockParcelContext(tx, issueRef.parcelId);
      if (request.purchaserId !== command.actorId) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      assertRequestMutable(request);
      const issueRows = await tx.$queryRaw<
        { id: string; parcelId: string; resolvedAt: Date | null }[]
      >`
        SELECT id, "parcelId", "resolvedAt"
        FROM "Issue"
        WHERE id = ${command.issueId}::uuid
        FOR UPDATE
      `;
      const issue = issueRows[0];
      if (issue === undefined) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (issue.parcelId !== parcel.id) {
        throw new ApiError(404, 'NOT_FOUND');
      }
      if (issue.resolvedAt !== null) {
        throw new ApiError(409, 'INVALID_STATE', 'Проблема уже урегулирована');
      }
      if (parcel.status !== 'ISSUE') {
        throw new ApiError(409, 'INVALID_STATE', 'Посылка не находится в статусе проблемы');
      }
      assertVersion(parcel.version, command.dto.version);

      const resolvedAt = new Date();
      await tx.issue.update({
        where: { id: issue.id },
        data: { resolvedAt, resolution: command.dto.resolution },
      });
      const updatedParcel = await tx.parcel.update({
        where: { id: parcel.id },
        data: { status: 'DELIVERED', version: { increment: 1 } },
        select: PARCEL_SELECT,
      });
      const statuses = await recalculateStatuses(tx, request, order);

      await this.audit.write(
        {
          actorId: command.actorId,
          entity: 'Issue',
          entityId: issue.id,
          action: 'issue.resolved',
          changes: {
            parcelId: parcel.id,
            orderId: order.id,
            from: parcel.status,
            to: 'DELIVERED',
            parcelVersion: updatedParcel.version,
            orderStatus: statuses.nextOrderStatus,
            orderVersion: statuses.orderVersion,
            requestStatus: statuses.nextRequestStatus,
            requestVersion: statuses.requestVersion,
          },
          traceId: command.traceId,
        },
        tx,
      );

      await this.notifications.createMany(
        [
          {
            userId: request.organizerId,
            dedupKey: `issue.resolved:${issue.id}:${updatedParcel.version}`,
            type: 'issue.resolved',
            text: `Проблема с посылкой №${parcel.number} урегулирована`,
            path: `/orders/${order.id}`,
          },
        ],
        tx,
      );

      return toParcelView(updatedParcel);
    });
  }
}
