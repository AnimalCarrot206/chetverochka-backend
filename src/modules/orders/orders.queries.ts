import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { OrdersQueryDto } from './dto/order.dto.js';
import {
  ORDER_SELECT,
  toCourierOrderView,
  toOrderView,
  type CourierOrderView,
  type OrderView,
} from './orders.views.js';

const ORDER_LIST_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER'];

export type OrderProjection = OrderView | CourierOrderView;

export interface OrderListResult {
  data: OrderProjection[];
  meta: ListMeta;
}

function parsePeriod(
  fromValue: string | undefined,
  toValue: string | undefined,
): { from?: Date; to?: Date } {
  let from: Date | undefined;
  let to: Date | undefined;
  if (fromValue !== undefined) {
    from = new Date(fromValue);
    if (Number.isNaN(from.getTime())) {
      throw validationError('from', 'Некорректная дата');
    }
  }
  if (toValue !== undefined) {
    to = new Date(toValue);
    if (Number.isNaN(to.getTime())) {
      throw validationError('to', 'Некорректная дата');
    }
  }
  if (from !== undefined && to !== undefined && from.getTime() >= to.getTime()) {
    throw validationError('from', 'Начало периода должно быть раньше конца');
  }
  return { ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
}

export class ListOrdersQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: OrdersQueryDto,
  ) {}
}

@QueryHandler(ListOrdersQuery)
export class ListOrdersHandler implements IQueryHandler<ListOrdersQuery, OrderListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListOrdersQuery): Promise<OrderListResult> {
    assertRole(query.actorRole, ORDER_LIST_ROLES);
    const { actorId, actorRole } = query;
    const params = query.query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const period = parsePeriod(params.from, params.to);

    return this.prisma.$transaction(async (tx) => {
      const where: Prisma.PurchaseOrderWhereInput = {};
      if (actorRole === 'SUPPLIER') {
        const supplier = await tx.supplier.findUnique({
          where: { userId: actorId },
          select: { id: true },
        });
        if (supplier === null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        where.supplierId = supplier.id;
        where.revision = {
          ...(params.requestId === undefined ? {} : { requestId: params.requestId }),
          request: { deletedAt: null, event: { deletedAt: null } },
        };
      } else if (actorRole === 'COURIER') {
        where.courierId = actorId;
        where.revision = {
          ...(params.requestId === undefined ? {} : { requestId: params.requestId }),
          request: { deletedAt: null, event: { deletedAt: null } },
        };
      } else {
        const requestWhere: Prisma.PurchaseRequestWhereInput = {
          deletedAt: null,
          event: { deletedAt: null },
        };
        if (actorRole === 'ORGANIZER') {
          requestWhere.event = { organizerId: actorId, deletedAt: null };
        } else {
          requestWhere.purchaserId = actorId;
        }
        where.revision = {
          ...(params.requestId === undefined ? {} : { requestId: params.requestId }),
          request: requestWhere,
        };
      }
      if (params.status !== undefined) {
        where.status = params.status;
      }
      if (period.from !== undefined || period.to !== undefined) {
        where.createdAt = {
          ...(period.from === undefined ? {} : { gte: period.from }),
          ...(period.to === undefined ? {} : { lt: period.to }),
        };
      }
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
        data: rows.map((row) =>
          actorRole === 'COURIER' ? toCourierOrderView(row) : toOrderView(row),
        ),
        meta: listMeta(page, pageSize, total),
      };
    });
  }
}

export class GetOrderQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly orderId: string,
  ) {}
}

@QueryHandler(GetOrderQuery)
export class GetOrderHandler implements IQueryHandler<GetOrderQuery, OrderView | CourierOrderView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetOrderQuery): Promise<OrderView | CourierOrderView> {
    assertRole(query.actorRole, ORDER_LIST_ROLES);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(query.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    const { actorId, actorRole } = query;
    const where: Prisma.PurchaseOrderWhereInput = {
      id: query.orderId,
      revision: {
        request: {
          deletedAt: null,
          event: { deletedAt: null },
        },
      },
    };
    if (actorRole === 'ORGANIZER') {
      where.revision = {
        request: {
          deletedAt: null,
          event: { organizerId: actorId, deletedAt: null },
        },
      };
    } else if (actorRole === 'PURCHASER') {
      where.revision = {
        request: { purchaserId: actorId, deletedAt: null, event: { deletedAt: null } },
      };
    } else if (actorRole === 'SUPPLIER') {
      where.supplier = { userId: actorId };
    } else {
      where.courierId = actorId;
    }
    const row = await this.prisma.purchaseOrder.findFirst({
      where,
      select: ORDER_SELECT,
    });
    if (row === null) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return actorRole === 'COURIER' ? toCourierOrderView(row) : toOrderView(row);
  }
}
