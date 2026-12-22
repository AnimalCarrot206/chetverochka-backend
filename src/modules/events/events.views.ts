import { Prisma, type EventStatus } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { isUuid } from '../../common/uuid.js';

export const EVENT_SELECT = {
  id: true,
  organizerId: true,
  name: true,
  type: true,
  description: true,
  location: true,
  startAt: true,
  endAt: true,
  budget: true,
  status: true,
  version: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.EventSelect;

export type EventRow = Prisma.EventGetPayload<{ select: typeof EVENT_SELECT }>;
export type EventsDb = Prisma.TransactionClient;

export interface EventView {
  id: string;
  organizerId: string;
  name: string;
  type: string;
  description: string | null;
  location: string;
  startAt: Date;
  endAt: Date;
  budget: string;
  committed: string;
  remaining: string;
  paid: string;
  status: EventStatus;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}

export async function buildEventViews(db: EventsDb, rows: EventRow[]): Promise<EventView[]> {
  if (rows.length === 0) {
    return [];
  }
  const ids = rows.map((row) => row.id);
  const [requests, payments] = await Promise.all([
    db.purchaseRequest.findMany({
      where: {
        eventId: { in: ids },
        deletedAt: null,
        status: { not: 'CANCELLED' },
      },
      select: { eventId: true, committed: true },
    }),
    db.payment.findMany({
      where: {
        order: {
          revision: {
            request: {
              eventId: { in: ids },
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
  ]);

  const committedByEvent = new Map<string, Prisma.Decimal>();
  for (const request of requests) {
    const current = committedByEvent.get(request.eventId) ?? new Prisma.Decimal(0);
    committedByEvent.set(request.eventId, current.plus(request.committed));
  }

  const paidByEvent = new Map<string, Prisma.Decimal>();
  for (const payment of payments) {
    const eventId = payment.order.revision.request.eventId;
    const current = paidByEvent.get(eventId) ?? new Prisma.Decimal(0);
    paidByEvent.set(eventId, current.plus(payment.amount));
  }

  return rows.map((row) => {
    const committed = committedByEvent.get(row.id) ?? new Prisma.Decimal(0);
    const paid = paidByEvent.get(row.id) ?? new Prisma.Decimal(0);
    return {
      id: row.id,
      organizerId: row.organizerId,
      name: row.name,
      type: row.type,
      description: row.description,
      location: row.location,
      startAt: row.startAt,
      endAt: row.endAt,
      budget: row.budget.toFixed(2),
      committed: committed.toFixed(2),
      remaining: row.budget.minus(committed).toFixed(2),
      paid: paid.toFixed(2),
      status: row.status,
      version: row.version,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  });
}

export async function loadEventView(
  db: EventsDb,
  where: Prisma.EventWhereInput,
): Promise<EventView> {
  const row = await db.event.findFirst({ where, select: EVENT_SELECT });
  if (row === null) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const [view] = await buildEventViews(db, [row]);
  if (view === undefined) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return view;
}

export async function lockEvent(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
): Promise<{ id: string; organizerId: string; status: EventStatus; version: number }> {
  if (!isUuid(id)) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  const rows = await tx.$queryRaw<
    { id: string; organizerId: string; status: EventStatus; version: number }[]
  >`
    SELECT id, "organizerId", status, version
    FROM "Event"
    WHERE id = ${id}::uuid AND "deletedAt" IS NULL
    FOR UPDATE
  `;
  const row = rows[0];
  if (row?.organizerId !== actorId) {
    throw new ApiError(404, 'NOT_FOUND');
  }
  return row;
}
