import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import {
  Prisma,
  type EventStatus,
  type RequestStatus,
  type Role,
} from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import type { CancelEventDto, CreateEventDto, UpdateEventDto } from './dto/event.dto.js';
import { EVENT_SELECT, buildEventViews, lockEvent, type EventView } from './events.views.js';

const ORGANIZER_ROLES: readonly Role[] = ['ORGANIZER'];
const TERMINAL_REQUEST_STATUSES: RequestStatus[] = ['COMPLETED', 'CANCELLED', 'ARCHIVED'];

function assertVersion(actual: number, expected: number): void {
  if (actual !== expected) {
    throw new ApiError(409, 'VERSION_CONFLICT');
  }
}

function parseDate(value: string, field: string): Date {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw validationError(field, 'Некорректная дата');
  }
  return date;
}

function parseBudget(value: string): Prisma.Decimal {
  const budget = new Prisma.Decimal(value);
  if (budget.lte(0)) {
    throw validationError('budget', 'Бюджет должен быть больше нуля');
  }
  return budget;
}

function normalizeDescription(value: string | null | undefined): string | null | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function assertDates(startAt: Date, endAt: Date): void {
  if (endAt.getTime() < startAt.getTime()) {
    throw validationError('endAt', 'Дата окончания не может быть раньше даты начала');
  }
}

export class CreateEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly dto: CreateEventDto,
  ) {}
}

@CommandHandler(CreateEventCommand)
export class CreateEventHandler implements ICommandHandler<CreateEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: CreateEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    const startAt = parseDate(dto.startAt, 'startAt');
    const endAt = parseDate(dto.endAt, 'endAt');
    assertDates(startAt, endAt);
    const budget = parseBudget(dto.budget);
    const description = normalizeDescription(dto.description) ?? null;

    return this.prisma.$transaction(async (tx) => {
      const event = await tx.event.create({
        data: {
          organizerId: command.actorId,
          name: dto.name,
          type: dto.type,
          location: dto.location,
          startAt,
          endAt,
          budget,
          description,
        },
        select: EVENT_SELECT,
      });
      const [view] = await buildEventViews(tx, [event]);
      if (view === undefined) {
        throw new ApiError(500, 'INTERNAL_ERROR');
      }
      return view;
    });
  }
}

export class UpdateEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly dto: UpdateEventDto,
  ) {}
}

@CommandHandler(UpdateEventCommand)
export class UpdateEventHandler implements ICommandHandler<UpdateEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: UpdateEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    const { dto } = command;
    return this.prisma.$transaction(async (tx) => {
      const locked = await lockEvent(tx, command.eventId, command.actorId);
      if (locked.status !== 'PLANNING' && locked.status !== 'ACTIVE') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, dto.version);

      const existing = await tx.event.findUniqueOrThrow({
        where: { id: locked.id },
        select: EVENT_SELECT,
      });

      const hasChanges =
        dto.name !== undefined ||
        dto.type !== undefined ||
        dto.location !== undefined ||
        dto.startAt !== undefined ||
        dto.endAt !== undefined ||
        dto.budget !== undefined ||
        dto.description !== undefined;
      if (!hasChanges) {
        throw validationError('body', 'Укажите хотя бы одно поле для изменения');
      }

      const startAt =
        dto.startAt === undefined ? existing.startAt : parseDate(dto.startAt, 'startAt');
      const endAt = dto.endAt === undefined ? existing.endAt : parseDate(dto.endAt, 'endAt');
      assertDates(startAt, endAt);
      const budget = dto.budget === undefined ? existing.budget : parseBudget(dto.budget);

      const committed = await tx.purchaseRequest.aggregate({
        where: {
          eventId: locked.id,
          deletedAt: null,
          status: { not: 'CANCELLED' },
        },
        _sum: { committed: true },
      });
      const committedSum = committed._sum.committed ?? new Prisma.Decimal(0);
      if (budget.lt(committedSum)) {
        throw new ApiError(
          409,
          'BUDGET_EXCEEDED',
          'Бюджет не может быть меньше действующих обязательств',
          { details: { committed: committedSum.toFixed(2), budget: budget.toFixed(2) } },
        );
      }

      const conflictingRequest = await tx.purchaseRequest.findFirst({
        where: {
          eventId: locked.id,
          deletedAt: null,
          status: { notIn: TERMINAL_REQUEST_STATUSES },
          deadline: { gt: endAt },
        },
        select: { id: true },
      });
      if (conflictingRequest !== null) {
        throw validationError(
          'endAt',
          'Дата окончания не может быть раньше срока действующих заявок',
        );
      }

      const data: Prisma.EventUpdateInput = { version: { increment: 1 } };
      if (dto.name !== undefined) {
        data.name = dto.name;
      }
      if (dto.type !== undefined) {
        data.type = dto.type;
      }
      if (dto.location !== undefined) {
        data.location = dto.location;
      }
      if (dto.startAt !== undefined) {
        data.startAt = startAt;
      }
      if (dto.endAt !== undefined) {
        data.endAt = endAt;
      }
      if (dto.budget !== undefined) {
        data.budget = budget;
      }
      if (dto.description !== undefined) {
        data.description = normalizeDescription(dto.description) ?? null;
      }

      const updated = await tx.event.update({
        where: { id: locked.id },
        data,
        select: EVENT_SELECT,
      });
      const [view] = await buildEventViews(tx, [updated]);
      if (view === undefined) {
        throw new ApiError(500, 'INTERNAL_ERROR');
      }
      return view;
    });
  }
}

export class DeleteEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(DeleteEventCommand)
export class DeleteEventHandler implements ICommandHandler<DeleteEventCommand, void> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(command: DeleteEventCommand): Promise<void> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    await this.prisma.$transaction(async (tx) => {
      const locked = await lockEvent(tx, command.eventId, command.actorId);
      if (locked.status !== 'PLANNING') {
        throw new ApiError(409, 'INVALID_STATE');
      }
      assertVersion(locked.version, command.version);
      const requestsCount = await tx.purchaseRequest.count({
        where: { eventId: locked.id },
      });
      if (requestsCount > 0) {
        throw new ApiError(409, 'INVALID_STATE');
      }
      await tx.event.update({
        where: { id: locked.id },
        data: { deletedAt: new Date(), version: { increment: 1 } },
      });
    });
  }
}

async function transition(
  prisma: PrismaService,
  actorId: string,
  eventId: string,
  version: number,
  allowedFrom: readonly EventStatus[],
  target: EventStatus,
  extra?: (tx: Prisma.TransactionClient, eventId: string) => Promise<void>,
): Promise<EventView> {
  return prisma.$transaction(async (tx) => {
    const locked = await lockEvent(tx, eventId, actorId);
    if (!allowedFrom.includes(locked.status)) {
      throw new ApiError(409, 'INVALID_STATE');
    }
    assertVersion(locked.version, version);
    if (extra !== undefined) {
      await extra(tx, locked.id);
    }
    const updated = await tx.event.update({
      where: { id: locked.id },
      data: { status: target, version: { increment: 1 } },
      select: EVENT_SELECT,
    });
    const [view] = await buildEventViews(tx, [updated]);
    if (view === undefined) {
      throw new ApiError(500, 'INTERNAL_ERROR');
    }
    return view;
  });
}

export class ActivateEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(ActivateEventCommand)
export class ActivateEventHandler implements ICommandHandler<ActivateEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  execute(command: ActivateEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return transition(
      this.prisma,
      command.actorId,
      command.eventId,
      command.version,
      ['PLANNING'],
      'ACTIVE',
    );
  }
}

export class CompleteEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(CompleteEventCommand)
export class CompleteEventHandler implements ICommandHandler<CompleteEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  execute(command: CompleteEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return transition(
      this.prisma,
      command.actorId,
      command.eventId,
      command.version,
      ['ACTIVE'],
      'COMPLETED',
      async (tx, eventId) => {
        const openRequests = await tx.purchaseRequest.count({
          where: {
            eventId,
            deletedAt: null,
            status: { notIn: TERMINAL_REQUEST_STATUSES },
          },
        });
        if (openRequests > 0) {
          throw new ApiError(409, 'INVALID_STATE');
        }
      },
    );
  }
}

export class CancelEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly dto: CancelEventDto,
  ) {}
}

@CommandHandler(CancelEventCommand)
export class CancelEventHandler implements ICommandHandler<CancelEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  execute(command: CancelEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return transition(
      this.prisma,
      command.actorId,
      command.eventId,
      command.dto.version,
      ['PLANNING', 'ACTIVE'],
      'CANCELLED',
      async (tx, eventId) => {
        const order = await tx.purchaseOrder.findFirst({
          where: { revision: { request: { eventId } } },
          select: { id: true },
        });
        if (order !== null) {
          throw new ApiError(409, 'INVALID_STATE');
        }
        await tx.purchaseRequest.updateMany({
          where: {
            eventId,
            deletedAt: null,
            status: { notIn: TERMINAL_REQUEST_STATUSES },
          },
          data: {
            status: 'CANCELLED',
            committed: new Prisma.Decimal(0),
            version: { increment: 1 },
          },
        });
      },
    );
  }
}

export class ArchiveEventCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly eventId: string,
    public readonly version: number,
  ) {}
}

@CommandHandler(ArchiveEventCommand)
export class ArchiveEventHandler implements ICommandHandler<ArchiveEventCommand, EventView> {
  constructor(private readonly prisma: PrismaService) {}

  execute(command: ArchiveEventCommand): Promise<EventView> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    return transition(
      this.prisma,
      command.actorId,
      command.eventId,
      command.version,
      ['COMPLETED', 'CANCELLED'],
      'ARCHIVED',
    );
  }
}
