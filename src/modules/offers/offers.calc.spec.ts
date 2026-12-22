import { Prisma } from '../../generated/prisma/client.js';
import {
  computeBudgetImpact,
  computeOrderTotal,
  computeSubtotal,
  sumMoney,
} from './offers.calc.js';

describe('offers estimate calculations', () => {
  it('T09: counts delivery once per supplier and calculates 936.50 with 63.50 remaining', () => {
    const firstSubtotals = [computeSubtotal('3', '125.50'), computeSubtotal('2', '80.00')];
    expect(firstSubtotals.map((value) => value.toFixed(2))).toEqual(['376.50', '160.00']);
    const firstOrderTotal = computeOrderTotal(firstSubtotals, '100.00');
    expect(firstOrderTotal.toFixed(2)).toBe('636.50');

    const secondSubtotals = [computeSubtotal('1', '250.00')];
    const secondOrderTotal = computeOrderTotal(secondSubtotals, '50.00');
    expect(secondOrderTotal.toFixed(2)).toBe('300.00');

    const revisionTotal = sumMoney([firstOrderTotal, secondOrderTotal]);
    expect(revisionTotal.toFixed(2)).toBe('936.50');

    const impact = computeBudgetImpact({
      total: revisionTotal,
      requestBudgetLimit: new Prisma.Decimal('1000.00'),
      eventBudget: new Prisma.Decimal('1000.00'),
      otherCommitted: new Prisma.Decimal('0.00'),
    });
    expect(impact.requestRemaining).toBe('63.50');
    expect(impact.eventRequired).toBe('936.50');
    expect(impact.eventRemaining).toBe('63.50');
    expect(impact.requestExceeded).toBe(false);
    expect(impact.eventExceeded).toBe(false);
  });

  it('T10: rounds 0.125 * 10.04 = 1.26 by HALF_UP', () => {
    expect(computeSubtotal('0.125', '10.04').toFixed(2)).toBe('1.26');
    expect(computeOrderTotal([computeSubtotal('0.125', '10.04')], '0.00').toFixed(2)).toBe('1.26');
  });
});
