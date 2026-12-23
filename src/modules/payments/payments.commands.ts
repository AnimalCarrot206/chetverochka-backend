import { CommandHandler, type ICommandHandler } from '@nestjs/cqrs';
import {
  Prisma,
  type OrderStatus,
  type Payment,
  type Role,
} from '../../generated/prisma/client.js';
import { assertRole } from '../../common/access.js';
import { ApiError } from '../../common/errors/api-error.js';
import { runSerializableTransaction } from '../../common/transaction-retry.js';
import { isUuid } from '../../common/uuid.js';
import { AuditService } from '../../infrastructure/audit/audit.service.js';
import { PrismaService } from '../../infrastructure/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { assertVersion, formatRequestNumber, lockRequest } from '../requests/requests.views.js';
import type { PayOrderDto } from './dto/payment.dto.js';
import { isValidIdempotencyKey } from './payments.rules.js';

const ORGANIZER_ROLES: readonly Role[] = ['ORGANIZER'];

const PAYMENT_SELECT = {
  id: true,
  orderId: true,
  amount: true,
  paidAt: true,
} satisfies Prisma.PaymentSelect;

type PaymentRow = Prisma.PaymentGetPayload<{ select: typeof PAYMENT_SELECT }>;

export interface PaymentView {
  id: string;
  orderId: string;
  amount: string;
  paidAt: Date;
  mode: 'SIMULATED';
}

export interface PayOrderResult {
  payment: PaymentView;
  orderStatus: OrderStatus;
}

interface LockedOrder {
  id: string;
  status: OrderStatus;
  version: number;
  orderTotal: string;
  serial: number;
  organizerId: string;
  purchaserId: string | null;
  supplierUserId: string;
}

export function toPaymentView(row: PaymentRow | Payment): PaymentView {
  return {
    id: row.id,
    orderId: row.orderId,
    amount: row.amount.toFixed(2),
    paidAt: row.paidAt,
    mode: 'SIMULATED',
  };
}

export class PayOrderCommand {
  constructor(
    public readonly actorId: string,
    public readonly actorRole: Role,
    public readonly traceId: string,
    public readonly orderId: string,
    public readonly requestKey: string | undefined,
    public readonly dto: PayOrderDto,
  ) {}
}

@CommandHandler(PayOrderCommand)
export class PayOrderHandler implements ICommandHandler<PayOrderCommand, PayOrderResult> {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  async execute(command: PayOrderCommand): Promise<PayOrderResult> {
    assertRole(command.actorRole, ORGANIZER_ROLES);
    if (!isUuid(command.orderId)) {
      throw new ApiError(404, 'NOT_FOUND');
    }
    if (!isValidIdempotencyKey(command.requestKey)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Некорректный заголовок Idempotency-Key', {
        details: { fields: [{ field: 'Idempotency-Key', reason: 'Ожидается UUID' }] },
      });
    }
    const requestKey = command.requestKey;

    try {
      return await runSerializableTransaction(this.prisma, async (tx) => {
        const reference = await tx.purchaseOrder.findUnique({
          where: { id: command.orderId },
          select: {
            revision: {
              select: {
                requestId: true,
                request: { select: { eventId: true } },
              },
            },
          },
        });
        if (reference === null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        await tx.$queryRaw`
          SELECT id FROM "Event" WHERE id = ${reference.revision.request.eventId}::uuid FOR UPDATE
        `;
        const request = await lockRequest(tx, reference.revision.requestId);
        if (request === undefined || request.eventDeletedAt !== null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        const rows = await tx.$queryRaw<LockedOrder[]>`
          SELECT o.id, o.status, o.version, o.total::text AS "orderTotal",
            req.serial, e."organizerId", req."purchaserId", s."userId" AS "supplierUserId"
          FROM "PurchaseOrder" o
          JOIN "Revision" rev ON rev.id = o."revisionId"
          JOIN "PurchaseRequest" req ON req.id = rev."requestId"
          JOIN "Event" e ON e.id = req."eventId"
          JOIN "Supplier" s ON s.id = o."supplierId"
          WHERE o.id = ${command.orderId}::uuid
            AND req."deletedAt" IS NULL
            AND e."deletedAt" IS NULL
          FOR UPDATE OF o
        `;
        const locked = rows[0];
        if (locked?.organizerId !== command.actorId) {
          throw new ApiError(404, 'NOT_FOUND');
        }

        // Повтор с тем же ключом и тем же заказом возвращает прежний результат
        // до проверки устаревшей версии.
        const byKey = await tx.payment.findUnique({
          where: { requestKey },
          select: PAYMENT_SELECT,
        });
        if (byKey !== null) {
          if (byKey.orderId !== locked.id) {
            throw new ApiError(
              409,
              'PAYMENT_EXISTS',
              'Ключ идемпотентности уже использован для другого заказа',
            );
          }
          return { payment: toPaymentView(byKey), orderStatus: locked.status };
        }

        const byOrder = await tx.payment.findUnique({
          where: { orderId: locked.id },
          select: PAYMENT_SELECT,
        });
        if (byOrder !== null) {
          throw new ApiError(409, 'PAYMENT_EXISTS');
        }
        if (locked.status !== 'AWAITING_PAYMENT') {
          throw new ApiError(409, 'INVALID_STATE', 'Заказ нельзя оплатить в текущем статусе');
        }
        assertVersion(locked.version, command.dto.version);

        const amount = new Prisma.Decimal(locked.orderTotal);
        const created = await tx.payment.create({
          data: {
            orderId: locked.id,
            actorId: command.actorId,
            amount,
            requestKey,
          },
          select: PAYMENT_SELECT,
        });
        const updatedOrder = await tx.purchaseOrder.update({
          where: { id: locked.id },
          data: { status: 'PAID', version: { increment: 1 } },
          select: { version: true },
        });

        await this.audit.write(
          {
            actorId: command.actorId,
            entity: 'PurchaseOrder',
            entityId: locked.id,
            action: 'order.paid',
            changes: {
              from: locked.status,
              to: 'PAID',
              paymentId: created.id,
              amount: created.amount.toFixed(2),
              version: updatedOrder.version,
            },
            traceId: command.traceId,
          },
          tx,
        );

        const dedupKey = `order.paid:${locked.id}:${updatedOrder.version}`;
        const entries = [
          {
            userId: locked.supplierUserId,
            dedupKey,
            type: 'order.paid',
            text: `Заказ по заявке ${formatRequestNumber(locked.serial)} оплачен на сумму ${created.amount.toFixed(2)} ₽`,
            path: `/orders/${locked.id}`,
          },
        ];
        if (locked.purchaserId !== null) {
          entries.push({
            userId: locked.purchaserId,
            dedupKey,
            type: 'order.paid',
            text: `Организатор оплатил заказ по заявке ${formatRequestNumber(locked.serial)}`,
            path: `/orders/${locked.id}`,
          });
        }
        await this.notifications.createMany(entries, tx);

        return { payment: toPaymentView(created), orderStatus: 'PAID' };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const payment = await this.prisma.payment.findUnique({
          where: { requestKey },
          select: PAYMENT_SELECT,
        });
        if (payment === null) {
          throw new ApiError(409, 'PAYMENT_EXISTS');
        }
        if (payment.orderId !== command.orderId) {
          throw new ApiError(
            409,
            'PAYMENT_EXISTS',
            'Ключ идемпотентности уже использован для другого заказа',
          );
        }
        const order = await this.prisma.purchaseOrder.findUnique({
          where: { id: payment.orderId },
          select: { status: true },
        });
        if (order === null) {
          throw new ApiError(404, 'NOT_FOUND');
        }
        return { payment: toPaymentView(payment), orderStatus: order.status };
      }
      throw error;
    }
  }
}
