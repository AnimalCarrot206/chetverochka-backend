import { Injectable } from '@nestjs/common';
import {
  Prisma,
  type OrderStatus,
  type RequestStatus,
  type Role,
} from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { DashboardQueryDto } from './dto/dashboard.dto.js';

export interface DashboardCounterView {
  key: string;
  label: string;
  count: number | null;
  amount: string | null;
}

export interface DashboardTaskView {
  id: string;
  kind: string;
  title: string;
  subtitle: string | null;
  status: string;
  deadline: Date | null;
  path: string;
}

export interface DashboardRecentView {
  id: string;
  type: string;
  text: string;
  path: string | null;
  createdAt: Date;
}

export interface DashboardSpendingView {
  eventId: string;
  eventName: string;
  budget: string;
  committed: string;
  paid: string;
  remaining: string;
}

export interface DashboardView {
  role: Role;
  counters: DashboardCounterView[];
  tasks: DashboardTaskView[];
  recent: DashboardRecentView[];
  spending: DashboardSpendingView[];
}

const ACTIVE_REQUEST_STATUSES: RequestStatus[] = [
  'DRAFT',
  'NEW',
  'COLLECTING',
  'REVIEW',
  'REWORK',
  'APPROVED',
  'ORDERED',
  'IN_DELIVERY',
  'PARTIAL',
];

const ASSIGNED_REQUEST_STATUSES: RequestStatus[] = [
  'COLLECTING',
  'REVIEW',
  'REWORK',
  'APPROVED',
  'ORDERED',
  'IN_DELIVERY',
  'PARTIAL',
];

const SUPPLIER_ORDER_STATUSES: OrderStatus[] = ['AWAITING_PAYMENT', 'PAID', 'PACKING', 'READY'];

const COURIER_ORDER_STATUSES: OrderStatus[] = ['READY', 'IN_DELIVERY', 'DELIVERED'];

function countCounter(key: string, label: string, count: number): DashboardCounterView {
  return { key, label, count, amount: null };
}

function amountCounter(key: string, label: string, value: Prisma.Decimal): DashboardCounterView {
  return { key, label, count: null, amount: value.toFixed(2) };
}

function zero(): Prisma.Decimal {
  return new Prisma.Decimal(0);
}

function formatAddressRoute(pickup: string, destination: string): string {
  return `${pickup} → ${destination}`;
}

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async getDashboard(userId: string, role: Role, query: DashboardQueryDto): Promise<DashboardView> {
    const createdAt = this.buildDateFilter(query);
    const recent = await this.loadRecent(userId, createdAt);

    switch (role) {
      case 'ORGANIZER':
        return this.organizerDashboard({ userId, createdAt, eventId: query.eventId }, recent);
      case 'PURCHASER':
        return this.purchaserDashboard({ userId, createdAt }, recent);
      case 'SUPPLIER':
        return this.supplierDashboard({ userId, createdAt }, recent);
      case 'COURIER':
        return this.courierDashboard({ userId, createdAt }, recent);
      case 'ADMIN':
        return this.adminDashboard({ createdAt }, recent);
    }
  }

  private buildDateFilter(query: DashboardQueryDto): Prisma.DateTimeFilter | undefined {
    const from = query.from === undefined ? undefined : new Date(query.from);
    const to = query.to === undefined ? undefined : new Date(query.to);
    if (from !== undefined && to !== undefined && from.getTime() >= to.getTime()) {
      throw new ApiError(400, 'VALIDATION_ERROR', undefined, {
        details: {
          fields: [{ field: 'from', reason: 'Начало периода должно быть раньше конца' }],
        },
      });
    }
    const filter: Prisma.DateTimeFilter = {};
    if (from !== undefined) {
      filter.gte = from;
    }
    if (to !== undefined) {
      filter.lt = to;
    }
    return Object.keys(filter).length > 0 ? filter : undefined;
  }

  private loadRecent(
    userId: string,
    createdAt: Prisma.DateTimeFilter | undefined,
  ): Promise<DashboardRecentView[]> {
    return this.prisma.notification.findMany({
      where: { userId, ...(createdAt === undefined ? {} : { createdAt }) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 10,
      select: { id: true, type: true, text: true, path: true, createdAt: true },
    });
  }

  private async organizerDashboard(
    context: {
      userId: string;
      createdAt: Prisma.DateTimeFilter | undefined;
      eventId: string | undefined;
    },
    recent: DashboardRecentView[],
  ): Promise<DashboardView> {
    const eventWhere: Prisma.EventWhereInput = {
      organizerId: context.userId,
      deletedAt: null,
      ...(context.createdAt === undefined ? {} : { createdAt: context.createdAt }),
      ...(context.eventId === undefined ? {} : { id: context.eventId }),
    };

    const events = await this.prisma.event.findMany({
      where: eventWhere,
      select: { id: true, name: true, budget: true },
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
    });

    const eventIds = events.map((event) => event.id);
    const [requests, payments, tasks] = await Promise.all([
      eventIds.length === 0
        ? Promise.resolve([])
        : this.prisma.purchaseRequest.findMany({
            where: {
              eventId: { in: eventIds },
              deletedAt: null,
              status: { not: 'CANCELLED' },
            },
            select: { eventId: true, committed: true },
          }),
      eventIds.length === 0
        ? Promise.resolve([])
        : this.prisma.payment.findMany({
            where: {
              order: {
                revision: {
                  request: {
                    eventId: { in: eventIds },
                    deletedAt: null,
                  },
                },
              },
            },
            select: {
              amount: true,
              order: {
                select: {
                  revision: {
                    select: {
                      request: { select: { eventId: true } },
                    },
                  },
                },
              },
            },
          }),
      this.prisma.purchaseRequest.findMany({
        where: {
          event: { organizerId: context.userId, deletedAt: null },
          deletedAt: null,
          status: { in: ACTIVE_REQUEST_STATUSES },
          deadline: { gte: new Date() },
          ...(context.createdAt === undefined ? {} : { createdAt: context.createdAt }),
          ...(context.eventId === undefined ? {} : { eventId: context.eventId }),
        },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        take: 10,
        select: {
          id: true,
          title: true,
          status: true,
          deadline: true,
          event: { select: { name: true } },
        },
      }),
    ]);

    const committedByEvent = new Map<string, Prisma.Decimal>();
    for (const request of requests) {
      const current = committedByEvent.get(request.eventId) ?? zero();
      committedByEvent.set(request.eventId, current.plus(request.committed));
    }

    const paidByEvent = new Map<string, Prisma.Decimal>();
    for (const payment of payments) {
      const eventId = payment.order.revision.request.eventId;
      const current = paidByEvent.get(eventId) ?? zero();
      paidByEvent.set(eventId, current.plus(payment.amount));
    }

    let budgetTotal = zero();
    let committedTotal = zero();
    let paidTotal = zero();
    const spending: DashboardSpendingView[] = events.map((event) => {
      const committed = committedByEvent.get(event.id) ?? zero();
      const paid = paidByEvent.get(event.id) ?? zero();
      const remaining = event.budget.minus(committed);
      budgetTotal = budgetTotal.plus(event.budget);
      committedTotal = committedTotal.plus(committed);
      paidTotal = paidTotal.plus(paid);
      return {
        eventId: event.id,
        eventName: event.name,
        budget: event.budget.toFixed(2),
        committed: committed.toFixed(2),
        paid: paid.toFixed(2),
        remaining: remaining.toFixed(2),
      };
    });
    const remainingTotal = budgetTotal.minus(committedTotal);

    return {
      role: 'ORGANIZER',
      counters: [
        amountCounter('budget', 'Бюджет мероприятий', budgetTotal),
        amountCounter('committed', 'Обязательства', committedTotal),
        amountCounter('paid', 'Оплачено', paidTotal),
        amountCounter('remaining', 'Остаток', remainingTotal),
      ],
      tasks: tasks.map((task) => ({
        id: task.id,
        kind: 'request',
        title: task.title,
        subtitle: task.event.name,
        status: task.status,
        deadline: task.deadline,
        path: `/requests/${task.id}`,
      })),
      recent,
      spending,
    };
  }

  private async purchaserDashboard(
    context: { userId: string; createdAt: Prisma.DateTimeFilter | undefined },
    recent: DashboardRecentView[],
  ): Promise<DashboardView> {
    const common = {
      deletedAt: null,
      ...(context.createdAt === undefined ? {} : { createdAt: context.createdAt }),
    } satisfies Prisma.PurchaseRequestWhereInput;

    const [freeCount, assignedCount, freeTasks, assignedTasks] = await Promise.all([
      this.prisma.purchaseRequest.count({
        where: { ...common, status: 'NEW', purchaserId: null },
      }),
      this.prisma.purchaseRequest.count({
        where: {
          ...common,
          purchaserId: context.userId,
          status: { in: ASSIGNED_REQUEST_STATUSES },
        },
      }),
      this.prisma.purchaseRequest.findMany({
        where: { ...common, status: 'NEW', purchaserId: null },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        take: 10,
        select: {
          id: true,
          title: true,
          status: true,
          deadline: true,
          event: { select: { name: true } },
        },
      }),
      this.prisma.purchaseRequest.findMany({
        where: {
          ...common,
          purchaserId: context.userId,
          status: { in: ASSIGNED_REQUEST_STATUSES },
        },
        orderBy: [{ deadline: 'asc' }, { id: 'asc' }],
        take: 10,
        select: {
          id: true,
          title: true,
          status: true,
          deadline: true,
          event: { select: { name: true } },
        },
      }),
    ]);

    return {
      role: 'PURCHASER',
      counters: [
        countCounter('freeRequests', 'Свободные заявки', freeCount),
        countCounter('assignedRequests', 'Взятые в работу', assignedCount),
      ],
      tasks: [
        ...freeTasks.map((task) => ({
          id: task.id,
          kind: 'free-request',
          title: task.title,
          subtitle: task.event.name,
          status: task.status,
          deadline: task.deadline,
          path: `/requests/${task.id}`,
        })),
        ...assignedTasks.map((task) => ({
          id: task.id,
          kind: 'assigned-request',
          title: task.title,
          subtitle: task.event.name,
          status: task.status,
          deadline: task.deadline,
          path: `/requests/${task.id}`,
        })),
      ],
      recent,
      spending: [],
    };
  }

  private async supplierDashboard(
    context: { userId: string; createdAt: Prisma.DateTimeFilter | undefined },
    recent: DashboardRecentView[],
  ): Promise<DashboardView> {
    const supplier = await this.prisma.supplier.findUnique({
      where: { userId: context.userId },
      select: { id: true },
    });
    if (supplier === null) {
      return {
        role: 'SUPPLIER',
        counters: [
          countCounter('activeInvitations', 'Активные приглашения', 0),
          countCounter('preparingOrders', 'Готовящиеся заказы', 0),
        ],
        tasks: [],
        recent,
        spending: [],
      };
    }

    const createdAt = context.createdAt;
    const now = new Date();
    const invitationWhere: Prisma.InvitationWhereInput = {
      supplierId: supplier.id,
      status: 'SENT',
      expiresAt: { gte: now },
      ...(createdAt === undefined ? {} : { createdAt }),
    };
    const orderWhere: Prisma.PurchaseOrderWhereInput = {
      supplierId: supplier.id,
      status: { in: SUPPLIER_ORDER_STATUSES },
      ...(createdAt === undefined ? {} : { createdAt }),
    };

    const [activeInvitations, preparingOrders, invitations, orders] = await Promise.all([
      this.prisma.invitation.count({ where: invitationWhere }),
      this.prisma.purchaseOrder.count({ where: orderWhere }),
      this.prisma.invitation.findMany({
        where: invitationWhere,
        orderBy: [{ expiresAt: 'asc' }, { id: 'asc' }],
        take: 10,
        select: {
          id: true,
          round: true,
          status: true,
          expiresAt: true,
          request: { select: { title: true } },
        },
      }),
      this.prisma.purchaseOrder.findMany({
        where: orderWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: {
          id: true,
          status: true,
          destination: true,
          createdAt: true,
          revision: { select: { request: { select: { title: true } } } },
        },
      }),
    ]);

    return {
      role: 'SUPPLIER',
      counters: [
        countCounter('activeInvitations', 'Активные приглашения', activeInvitations),
        countCounter('preparingOrders', 'Готовящиеся заказы', preparingOrders),
      ],
      tasks: [
        ...invitations.map((invitation) => ({
          id: invitation.id,
          kind: 'invitation',
          title: `Приглашение: ${invitation.request.title}`,
          subtitle: `Раунд ${invitation.round}`,
          status: invitation.status,
          deadline: invitation.expiresAt,
          path: `/invitations/${invitation.id}`,
        })),
        ...orders.map((order) => ({
          id: order.id,
          kind: 'order',
          title: `Заказ: ${order.revision.request.title}`,
          subtitle: order.destination,
          status: order.status,
          deadline: null,
          path: `/orders/${order.id}`,
        })),
      ],
      recent,
      spending: [],
    };
  }

  private async courierDashboard(
    context: { userId: string; createdAt: Prisma.DateTimeFilter | undefined },
    recent: DashboardRecentView[],
  ): Promise<DashboardView> {
    const createdAt = context.createdAt;
    const dateFilter = createdAt === undefined ? {} : { createdAt };
    const freeWhere: Prisma.PurchaseOrderWhereInput = {
      status: 'READY',
      courierId: null,
      ...dateFilter,
    };
    const assignedWhere: Prisma.PurchaseOrderWhereInput = {
      courierId: context.userId,
      status: { in: COURIER_ORDER_STATUSES },
      ...dateFilter,
    };

    const [freeCount, assignedCount, parcelsInWork, freeTasks, assignedTasks] = await Promise.all([
      this.prisma.purchaseOrder.count({ where: freeWhere }),
      this.prisma.purchaseOrder.count({ where: assignedWhere }),
      this.prisma.parcel.count({
        where: {
          status: { not: 'ACCEPTED' },
          order: {
            courierId: context.userId,
            status: { in: COURIER_ORDER_STATUSES },
          },
        },
      }),
      this.prisma.purchaseOrder.findMany({
        where: freeWhere,
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 10,
        select: { id: true, status: true, pickup: true, destination: true },
      }),
      this.prisma.purchaseOrder.findMany({
        where: assignedWhere,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        take: 10,
        select: { id: true, status: true, pickup: true, destination: true },
      }),
    ]);

    return {
      role: 'COURIER',
      counters: [
        countCounter('freeOrders', 'Свободные заказы', freeCount),
        countCounter('assignedOrders', 'Назначенные заказы', assignedCount),
        countCounter('parcelsInWork', 'Посылки в работе', parcelsInWork),
      ],
      tasks: [
        ...freeTasks.map((task) => ({
          id: task.id,
          kind: 'free-order',
          title: 'Свободный заказ',
          subtitle: formatAddressRoute(task.pickup, task.destination),
          status: task.status,
          deadline: null,
          path: `/orders/${task.id}`,
        })),
        ...assignedTasks.map((task) => ({
          id: task.id,
          kind: 'assigned-order',
          title: 'Назначенный заказ',
          subtitle: formatAddressRoute(task.pickup, task.destination),
          status: task.status,
          deadline: null,
          path: `/orders/${task.id}`,
        })),
      ],
      recent,
      spending: [],
    };
  }

  private async adminDashboard(
    context: { createdAt: Prisma.DateTimeFilter | undefined },
    recent: DashboardRecentView[],
  ): Promise<DashboardView> {
    const dateFilter = context.createdAt === undefined ? {} : { createdAt: context.createdAt };
    const [pendingCount, activeCount, pendingUsers] = await Promise.all([
      this.prisma.user.count({
        where: { role: { not: 'ADMIN' }, status: 'PENDING', deletedAt: null, ...dateFilter },
      }),
      this.prisma.user.count({
        where: { role: { not: 'ADMIN' }, status: 'ACTIVE', deletedAt: null, ...dateFilter },
      }),
      this.prisma.user.findMany({
        where: { role: { not: 'ADMIN' }, status: 'PENDING', deletedAt: null, ...dateFilter },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 10,
        select: { id: true, fullName: true, email: true, role: true, status: true },
      }),
    ]);

    return {
      role: 'ADMIN',
      counters: [
        countCounter('pendingUsers', 'Регистрации на проверке', pendingCount),
        countCounter('activeUsers', 'Активные пользователи', activeCount),
      ],
      tasks: pendingUsers.map((user) => ({
        id: user.id,
        kind: 'user',
        title: user.fullName,
        subtitle: `${user.email} · ${user.role}`,
        status: user.status,
        deadline: null,
        path: '/admin/users',
      })),
      recent,
      spending: [],
    };
  }
}
