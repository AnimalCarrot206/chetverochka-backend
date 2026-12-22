import { evaluateApprovalBudget } from './approvals.rules.js';

describe('evaluateApprovalBudget', () => {
  it('approves within existing limits without changing budgets', () => {
    const result = evaluateApprovalBudget({
      total: '936.50',
      requestBudgetLimit: '1000.00',
      eventBudget: '1000.00',
      otherCommitted: '0.00',
      confirmIncrease: false,
    });
    expect(result).toMatchObject({
      ok: true,
      budgetLimitChanged: false,
      eventBudgetChanged: false,
      requiredRequestLimit: '936.50',
      requiredEventBudget: '936.50',
    });
  });

  it('requires explicit confirmation when request limit or event budget is exceeded', () => {
    const result = evaluateApprovalBudget({
      total: '600.00',
      requestBudgetLimit: '500.00',
      eventBudget: '550.00',
      otherCommitted: '100.00',
      confirmIncrease: false,
    });
    expect(result).toMatchObject({
      ok: false,
      currentBudgetLimit: '500.00',
      currentEventBudget: '550.00',
      requiredRequestLimit: '600.00',
      requiredEventBudget: '700.00',
      requestExceeded: true,
      eventExceeded: true,
    });
  });

  it('accepts sufficient new limits when confirmed and rejects insufficient ones', () => {
    const confirmed = evaluateApprovalBudget({
      total: '600.00',
      requestBudgetLimit: '500.00',
      eventBudget: '550.00',
      otherCommitted: '100.00',
      confirmIncrease: true,
      newBudgetLimit: '700.00',
      newEventBudget: '800.00',
    });
    expect(confirmed).toMatchObject({
      ok: true,
      budgetLimitChanged: true,
      eventBudgetChanged: true,
    });

    const insufficient = evaluateApprovalBudget({
      total: '600.00',
      requestBudgetLimit: '500.00',
      eventBudget: '550.00',
      otherCommitted: '100.00',
      confirmIncrease: true,
      newBudgetLimit: '599.99',
      newEventBudget: '700.00',
    });
    expect(insufficient).toMatchObject({
      ok: false,
      requiredRequestLimit: '600.00',
      requiredEventBudget: '700.00',
    });
  });

  it('does not allow lowering a limit below current obligations', () => {
    const result = evaluateApprovalBudget({
      total: '200.00',
      requestBudgetLimit: '500.00',
      eventBudget: '1000.00',
      otherCommitted: '300.00',
      confirmIncrease: true,
      newBudgetLimit: '199.00',
      newEventBudget: '400.00',
    });
    expect(result).toMatchObject({
      ok: false,
      requiredRequestLimit: '200.00',
      requiredEventBudget: '500.00',
    });
  });
});
