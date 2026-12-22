import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs';
import { Prisma, type RequestStatus, type Role } from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { listMeta, type ListMeta } from '../../common/pagination.js';
import { validationError } from '../../common/validation.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { formatRequestNumber } from '../requests/requests.views.js';
import type {
  ReportDirection,
  ReportFiltersDto,
  ReportsExportQueryDto,
  ReportsRequestsQueryDto,
  ReportSortField,
} from './dto/report.dto.js';
import {
  buildReportsCsv,
  buildReportsXlsx,
  type ReportRowExport,
  type ReportTotalsExport,
} from './reports.export.js';

const REPORT_ROLES: readonly Role[] = ['ORGANIZER', 'PURCHASER'];

export type ReportRow = ReportRowExport;
export type ReportTotals = ReportTotalsExport;

export interface ReportsResult {
  data: ReportRow[];
  meta: ListMeta;
  totals: ReportTotals;
}

interface ReportRequestRow {
  id: string;
  serial: number;
  title: string;
  status: RequestStatus;
  deadline: Date;
  createdAt: Date;
  budgetLimit: Prisma.Decimal;
  committed: Prisma.Decimal;
  event: { name: string; organizer: { fullName: string } };
  purchaser: { fullName: string } | null;
}

function parsePeriod(fromValue: string, toValue: string): { from: Date; to: Date } {
  const from = new Date(fromValue);
  const to = new Date(toValue);
  if (Number.isNaN(from.getTime())) {
    throw validationError('from', 'Некорректная дата');
  }
  if (Number.isNaN(to.getTime())) {
    throw validationError('to', 'Некорректная дата');
  }
  if (from.getTime() >= to.getTime()) {
    throw validationError('from', 'Начало периода должно быть раньше конца');
  }
  return { from, to };
}

async function buildReport(
  prisma: PrismaService,
  actorId: string,
  actorRole: Role,
  filters: ReportFiltersDto,
): Promise<{ rows: ReportRow[]; totals: ReportTotals }> {
  assertRole(actorRole, REPORT_ROLES);
  const { from, to } = parsePeriod(filters.from, filters.to);

  const where: Prisma.PurchaseRequestWhereInput = {
    deletedAt: null,
    createdAt: { gte: from, lt: to },
  };
  if (actorRole === 'ORGANIZER') {
    where.event = { organizerId: actorId, deletedAt: null };
    if (filters.purchaserId !== undefined) {
      where.purchaserId = filters.purchaserId;
    }
  } else {
    where.purchaserId = actorId;
  }
  if (filters.eventId !== undefined) {
    where.eventId = filters.eventId;
  }
  if (filters.status !== undefined) {
    where.status = filters.status;
  }

  if (
    actorRole === 'PURCHASER' &&
    filters.purchaserId !== undefined &&
    filters.purchaserId !== actorId
  ) {
    return { rows: [], totals: emptyTotals() };
  }

  const requests = await prisma.purchaseRequest.findMany({
    where,
    select: {
      id: true,
      serial: true,
      title: true,
      status: true,
      deadline: true,
      createdAt: true,
      budgetLimit: true,
      committed: true,
      event: { select: { name: true, organizer: { select: { fullName: true } } } },
      purchaser: { select: { fullName: true } },
    },
  });

  const ids = requests.map((request) => request.id);
  const paidByRequest = new Map<string, Prisma.Decimal>();
  const acceptedByRequest = new Map<string, Date>();
  if (ids.length > 0) {
    const orders = await prisma.purchaseOrder.findMany({
      where: { revision: { requestId: { in: ids } } },
      select: {
        revision: { select: { requestId: true } },
        payment: { select: { amount: true } },
        parcels: { select: { acceptedAt: true } },
      },
    });
    for (const order of orders) {
      const requestId = order.revision.requestId;
      if (order.payment !== null) {
        const current = paidByRequest.get(requestId) ?? new Prisma.Decimal(0);
        paidByRequest.set(requestId, current.plus(order.payment.amount));
      }
      for (const parcel of order.parcels) {
        if (parcel.acceptedAt === null) {
          continue;
        }
        const current = acceptedByRequest.get(requestId);
        if (current === undefined || parcel.acceptedAt.getTime() > current.getTime()) {
          acceptedByRequest.set(requestId, parcel.acceptedAt);
        }
      }
    }
  }

  const rows: ReportRow[] = [];
  for (const request of requests as ReportRequestRow[]) {
    const paid = paidByRequest.get(request.id) ?? new Prisma.Decimal(0);
    const acceptedAt = acceptedByRequest.get(request.id) ?? null;
    if (filters.closedOnly === true) {
      const closed =
        request.status === 'COMPLETED' || (request.status === 'ARCHIVED' && acceptedAt !== null);
      if (!closed) {
        continue;
      }
    }
    rows.push({
      number: formatRequestNumber(request.serial),
      eventName: request.event.name,
      title: request.title,
      status: request.status,
      createdAt: request.createdAt,
      deadline: request.deadline,
      organizerName: request.event.organizer.fullName,
      purchaserName: request.purchaser?.fullName ?? null,
      budgetLimit: request.budgetLimit.toFixed(2),
      committed: request.committed.toFixed(2),
      paid: paid.toFixed(2),
      remainingToPay: request.committed.minus(paid).toFixed(2),
      acceptedAt,
    });
  }

  rows.sort((a, b) => {
    if (a.createdAt.getTime() !== b.createdAt.getTime()) {
      return b.createdAt.getTime() - a.createdAt.getTime();
    }
    return b.number.localeCompare(a.number);
  });

  const totalBudget = rows.reduce((sum, row) => sum.plus(row.budgetLimit), new Prisma.Decimal(0));
  const totalCommitted = rows.reduce((sum, row) => sum.plus(row.committed), new Prisma.Decimal(0));
  const totalPaid = rows.reduce((sum, row) => sum.plus(row.paid), new Prisma.Decimal(0));
  const totalRemaining = rows.reduce(
    (sum, row) => sum.plus(row.remainingToPay),
    new Prisma.Decimal(0),
  );
  return {
    rows,
    totals: {
      budgetLimit: totalBudget.toFixed(2),
      committed: totalCommitted.toFixed(2),
      paid: totalPaid.toFixed(2),
      remainingToPay: totalRemaining.toFixed(2),
    },
  };
}

function emptyTotals(): ReportTotals {
  return { budgetLimit: '0.00', committed: '0.00', paid: '0.00', remainingToPay: '0.00' };
}

function sortRows(
  rows: ReportRow[],
  query: { sort?: ReportSortField; direction?: ReportDirection },
): ReportRow[] {
  const sort = query.sort ?? 'createdAt';
  const direction = query.direction ?? 'desc';
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    let comparison: number;
    if (sort === 'deadline') {
      comparison = a.deadline.getTime() - b.deadline.getTime();
    } else if (sort === 'title') {
      comparison = a.title.localeCompare(b.title, 'ru');
    } else if (sort === 'status') {
      comparison = a.status.localeCompare(b.status);
    } else if (sort === 'budgetLimit') {
      comparison = Number(a.budgetLimit) - Number(b.budgetLimit);
    } else {
      comparison = a.createdAt.getTime() - b.createdAt.getTime();
    }
    if (comparison !== 0) {
      return comparison * factor;
    }
    return a.number.localeCompare(b.number) * factor;
  });
}

export class ListReportsRequestsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: ReportsRequestsQueryDto,
  ) {}
}

@QueryHandler(ListReportsRequestsQuery)
export class ListReportsRequestsHandler implements IQueryHandler<
  ListReportsRequestsQuery,
  ReportsResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ListReportsRequestsQuery): Promise<ReportsResult> {
    const { actorId, actorRole } = query;
    const page = query.query.page ?? 1;
    const pageSize = query.query.pageSize ?? 20;
    const report = await buildReport(this.prisma, actorId, actorRole, query.query);
    const sorted = sortRows(report.rows, query.query);
    const data = sorted.slice((page - 1) * pageSize, page * pageSize);
    return {
      data,
      meta: listMeta(page, pageSize, sorted.length),
      totals: report.totals,
    };
  }
}

export interface ReportExportResult {
  buffer: Buffer;
  contentType: string;
  filename: string;
}

export class ExportReportsRequestsQuery {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly query: ReportsExportQueryDto,
  ) {}
}

@QueryHandler(ExportReportsRequestsQuery)
export class ExportReportsRequestsHandler implements IQueryHandler<
  ExportReportsRequestsQuery,
  ReportExportResult
> {
  constructor(private readonly prisma: PrismaService) {}

  async execute(query: ExportReportsRequestsQuery): Promise<ReportExportResult> {
    const report = await buildReport(this.prisma, query.actorId, query.actorRole, query.query);
    const rows = sortRows(report.rows, { sort: 'createdAt', direction: 'desc' });
    if (query.query.format === 'csv') {
      return {
        buffer: Buffer.from(buildReportsCsv(rows, report.totals), 'utf8'),
        contentType: 'text/csv; charset=utf-8',
        filename: 'requests-report.csv',
      };
    }
    return {
      buffer: await buildReportsXlsx(rows, report.totals),
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename: 'requests-report.xlsx',
    };
  }
}
