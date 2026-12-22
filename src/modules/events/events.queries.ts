import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import type { Prisma, Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { isUuid } from '../../common/uuid.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { EventsQueryDto } from './dto/event.dto.js';
import { EVENT_SELECT, buildEventViews, loadEventView, type EventView } from './events.views.js';

const ORGANIZER_ROLES: readonly Role[] = ['ORGANIZER'];

export interface EventListResult {
  data: EventView[];
  meta: ListMeta;
}

export class ListEventsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: EventsQueryDto,
  ) {}
}

@QueryHandler(ListEventsQuery)
export class ListEventsHandler implements IQueryHandler<ListEventsQuery, EventListResult> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListEventsQuery): Promise<EventListResult> {
    assertRole(query.actorRole, ORGANIZER_ROLES);
    const { actorId } = query;
    const { query: params } = query;
    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 20;
    const sort = params.sort ?? 'createdAt';
    const direction = params.direction ?? 'desc';

    const where: Prisma.EventWhereInput = { organizerId: actorId, deletedAt: null };
    if (params.status !== undefined) {
      where.status = params.status;
    }

    let from: Date | undefined;
    let to: Date | undefined;
    if (params.from !== undefined) {
      from = new Date(params.from);
      if (Number.isNaN(from.getTime())) {
        throw validationError('from', 'Некорректная дата');
      }
    }
    if (params.to !== undefined) {
      to = new Date(params.to);
      if (Number.isNaN(to.getTime())) {
        throw validationError('to', 'Некорректная дата');
      }
    }
    if (from !== undefined && to !== undefined && from.getTime() >= to.getTime()) {
      throw validationError('from', 'Начало периода должно быть раньше конца');
    }
    if (from !== undefined || to !== undefined) {
      where.startAt = {
        ...(from === undefined ? {} : { gte: from }),
        ...(to === undefined ? {} : { lt: to }),
      };
    }

    const q = params.q?.trim();
    if (q !== undefined && q !== '') {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { type: { contains: q, mode: 'insensitive' } },
        { location: { contains: q, mode: 'insensitive' } },
        { description: { contains: q, mode: 'insensitive' } },
      ];
    }

    const primary: Prisma.EventOrderByWithRelationInput =
      sort === 'startAt'
        ? { startAt: direction }
        : sort === 'endAt'
          ? { endAt: direction }
          : sort === 'name'
            ? { name: direction }
            : sort === 'status'
              ? { status: direction }
              : sort === 'budget'
                ? { budget: direction }
                : { createdAt: direction };

    const [rows, total] = await Promise.all([
      this.prisma.event.findMany({
        where,
        orderBy: [primary, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: EVENT_SELECT,
      }),
      this.prisma.event.count({ where }),
    ]);

    return {
      data: await buildEventViews(this.prisma, rows),
      meta: listMeta(page, pageSize, total),
    };
  }
}

export class GetEventQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
  ) {}
}

@QueryHandler(GetEventQuery)
export class GetEventHandler implements IQueryHandler<GetEventQuery, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: GetEventQuery): Promise<EventView> {
    assertRole(query.actorRole, ORGANIZER_ROLES);
    if (!isUuid(query.eventId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    return loadEventView(this.prisma, {
      id: query.eventId,
      organizerId: query.actorId,
      deletedAt: null,
    });
  }
}
