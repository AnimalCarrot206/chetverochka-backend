import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { roundHalfUpMoney } from '../offers/offers.calc.js';

export interface ApprovalBudgetInput {
  total: Prisma.Decimal | string;
  requestBudgetLimit: Prisma.Decimal | string;
  eventBudget: Prisma.Decimal | string;
  otherCommitted: Prisma.Decimal | string;
  confirmIncrease: boolean;
  newBudgetLimit?: string;
  newEventBudget?: string;
}

export type ApprovalBudgetDecision =
  | {
      ok: true;
      budgetLimit: Prisma.Decimal;
      eventBudget: Prisma.Decimal;
      budgetLimitChanged: boolean;
      eventBudgetChanged: boolean;
      requiredRequestLimit: string;
      requiredEventBudget: string;
    }
  | {
      ok: false;
      currentBudgetLimit: string;
      currentEventBudget: string;
      requiredRequestLimit: string;
      requiredEventBudget: string;
      requestExceeded: boolean;
      eventExceeded: boolean;
    };

/**
 * Чистая проверка лимитов при утверждении (BR-06). Не уменьшает лимиты ниже
 * действующих обязательств и требует явного подтверждения при превышении.
 */
export function evaluateApprovalBudget(input: ApprovalBudgetInput): ApprovalBudgetDecision {
  const total = roundHalfUpMoney(new Prisma.Decimal(input.total));
  const currentBudgetLimit = roundHalfUpMoney(new Prisma.Decimal(input.requestBudgetLimit));
  const currentEventBudget = roundHalfUpMoney(new Prisma.Decimal(input.eventBudget));
  const otherCommitted = roundHalfUpMoney(new Prisma.Decimal(input.otherCommitted));
  const requiredRequestLimit = total;
  const requiredEventBudget = roundHalfUpMoney(otherCommitted.plus(total));
  const requestExceeded = requiredRequestLimit.gt(currentBudgetLimit);
  const eventExceeded = requiredEventBudget.gt(currentEventBudget);

  const targetBudgetLimit =
    input.newBudgetLimit === undefined
      ? currentBudgetLimit
      : roundHalfUpMoney(new Prisma.Decimal(input.newBudgetLimit));
  const targetEventBudget =
    input.newEventBudget === undefined
      ? currentEventBudget
      : roundHalfUpMoney(new Prisma.Decimal(input.newEventBudget));

  const limitsSufficient =
    targetBudgetLimit.gte(requiredRequestLimit) &&
    targetEventBudget.gte(requiredEventBudget) &&
    targetEventBudget.gte(otherCommitted);

  if ((requestExceeded || eventExceeded) && !input.confirmIncrease) {
    return {
      ok: false,
      currentBudgetLimit: currentBudgetLimit.toFixed(2),
      currentEventBudget: currentEventBudget.toFixed(2),
      requiredRequestLimit: requiredRequestLimit.toFixed(2),
      requiredEventBudget: requiredEventBudget.toFixed(2),
      requestExceeded,
      eventExceeded,
    };
  }

  if (!limitsSufficient) {
    return {
      ok: false,
      currentBudgetLimit: currentBudgetLimit.toFixed(2),
      currentEventBudget: currentEventBudget.toFixed(2),
      requiredRequestLimit: requiredRequestLimit.toFixed(2),
      requiredEventBudget: requiredEventBudget.toFixed(2),
      requestExceeded: requestExceeded || targetBudgetLimit.lt(requiredRequestLimit),
      eventExceeded: eventExceeded || targetEventBudget.lt(requiredEventBudget),
    };
  }

  return {
    ok: true,
    budgetLimit: targetBudgetLimit,
    eventBudget: targetEventBudget,
    budgetLimitChanged: !targetBudgetLimit.eq(currentBudgetLimit),
    eventBudgetChanged: !targetEventBudget.eq(currentEventBudget),
    requiredRequestLimit: requiredRequestLimit.toFixed(2),
    requiredEventBudget: requiredEventBudget.toFixed(2),
  };
}

export function budgetExceededError(
  decision: Extract<ApprovalBudgetDecision, { ok: false }>,
  details: { revisionNo: number; revisionTotal: string },
): ApiError {
  return new ApiError(409, 'BUDGET_EXCEEDED', undefined, {
    details: {
      requiredEventBudget: decision.requiredEventBudget,
      requiredRequestLimit: decision.requiredRequestLimit,
      currentEventBudget: decision.currentEventBudget,
      currentBudgetLimit: decision.currentBudgetLimit,
      requestExceeded: decision.requestExceeded,
      eventExceeded: decision.eventExceeded,
      revisionNo: details.revisionNo,
      revisionTotal: details.revisionTotal,
    },
  });
}
