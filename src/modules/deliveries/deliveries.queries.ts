import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { ORDER_SELECT, toCourierOrderView, type CourierOrderView } from '../orders/orders.views.js';
import { buildRouteStops, type RouteStopView } from './deliveries.rules.js';
import {
  PARCEL_SELECT,
  parcelAccessWhere,
  toParcelView,
  type ParcelView,
} from './deliveries.views.js';
import type { FreeOrdersQueryDto } from './dto/delivery.dto.js';

const PARCEL_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER'];

export interface FreeOrdersResult {
  data: CourierOrderView[];
  meta: ListMeta;
}

export class FreeOrdersQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: FreeOrdersQueryDto,
  ) {}
}

@QueryHandler(FreeOrdersQuery)
export class FreeOrdersHandler implements IQueryHandler<FreeOrdersQuery, FreeOrdersResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: FreeOrdersQuery): Promise<FreeOrdersResult> {
    assertRole(query.actorRole, ['COURIER']);
    const page = query.query.page ?? 1;
    const pageSize = query.query.pageSize ?? 20;
    const q = query.query.q?.trim() ?? '';
    if (q.length > 100) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Поисковый запрос слишком длинный', {
        details: { fields: [{ field: 'q', reason: 'Не более 100 символов' }] },
      });
    }
    const where: Prisma.PurchaseOrderWhereInput = {
      status: 'READY',
      courierId: null,
      revision: { request: { deletedAt: null, event: { deletedAt: null } } },
    };
    if (q !== '') {
      where.OR = [
        { pickup: { contains: q, mode: 'insensitive' } },
        { destination: { contains: q, mode: 'insensitive' } },
        { supplier: { name: { contains: q, mode: 'insensitive' } } },
      ];
    }
    return this.prisma.$transaction(async (tx) => {
      const [rows, total] = await Promise.all([
        tx.purchaseOrder.findMany({
          where,
          select: ORDER_SELECT,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          skip: (page - 1) * pageSize,
          take: pageSize,
        }),
        tx.purchaseOrder.count({ where }),
      ]);
      return {
        data: rows.map(toCourierOrderView),
        meta: listMeta(page, pageSize, total),
      };
    });
  }
}

export class GetOrderParcelsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly orderId: string,
  ) {}
}

@QueryHandler(GetOrderParcelsQuery)
export class GetOrderParcelsHandler implements IQueryHandler<GetOrderParcelsQuery, ParcelView[]> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetOrderParcelsQuery): Promise<ParcelView[]> {
    assertRole(query.actorRole, PARCEL_ROLES);
    if (!isUuid(query.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const where: Prisma.PurchaseOrderWhereInput = {
      id: query.orderId,
      ...parcelAccessWhere(
        query.actorId,
        query.actorRole as 'ORGANIZER' | 'PURCHASER' | 'SUPPLIER' | 'COURIER',
      ),
    };
    const order = await this.prisma.purchaseOrder.findFirst({ where, select: { id: true } });
    if (order === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const parcels = await this.prisma.parcel.findMany({
      where: { orderId: order.id },
      select: PARCEL_SELECT,
      orderBy: { number: 'asc' },
    });
    return parcels.map(toParcelView);
  }
}

export class GetParcelQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly parcelId: string,
  ) {}
}

@QueryHandler(GetParcelQuery)
export class GetParcelHandler implements IQueryHandler<GetParcelQuery, ParcelView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetParcelQuery): Promise<ParcelView> {
    assertRole(query.actorRole, PARCEL_ROLES);
    if (!isUuid(query.parcelId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const row = await this.prisma.parcel.findFirst({
      where: {
        id: query.parcelId,
        order: parcelAccessWhere(
          query.actorId,
          query.actorRole as 'ORGANIZER' | 'PURCHASER' | 'SUPPLIER' | 'COURIER',
        ),
      },
      select: PARCEL_SELECT,
    });
    if (row === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return toParcelView(row);
  }
}

export interface DeliveryRouteResult {
  stops: RouteStopView[];
}

export class GetDeliveryRouteQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
  ) {}
}

@QueryHandler(GetDeliveryRouteQuery)
export class GetDeliveryRouteHandler implements IQueryHandler<
  GetDeliveryRouteQuery,
  DeliveryRouteResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetDeliveryRouteQuery): Promise<DeliveryRouteResult> {
    assertRole(query.actorRole, ['COURIER']);
    const orders = await this.prisma.purchaseOrder.findMany({
      where: {
        courierId: query.actorId,
        revision: { request: { deletedAt: null, event: { deletedAt: null } } },
      },
      select: {
        id: true,
        pickup: true,
        destination: true,
        parcels: { select: { id: true, status: true } },
        revision: { select: { request: { select: { deadline: true, serial: true } } } },
      },
    });
    const stops = buildRouteStops(
      orders.map((order) => ({
        orderId: order.id,
        deadline: order.revision.request.deadline,
        serial: order.revision.request.serial,
        pickup: order.pickup,
        destination: order.destination,
        parcels: order.parcels.map((parcel) => ({
          id: parcel.id,
          status: parcel.status,
        })),
      })),
    );
    return { stops };
  }
}
