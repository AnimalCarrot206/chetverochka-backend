import { ApiError } from '../../common/errors/api-error.js';
import { planOrdersFromSnapshot } from './orders.rules.js';

const snapshot = {
  requestId: '11111111-1111-4111-8111-111111111111',
  round: 1,
  deadline: '2027-01-20T10:00:00.000Z',
  budgetLimit: '1000.00',
  groups: [
    {
      supplierId: '22222222-2222-4222-8222-222222222222',
      supplierName: 'Поставщик А',
      pickup: 'Москва, склад 1',
      delivery: '100.00',
      supplyAt: null,
      terms: null,
      lines: [
        {
          itemId: '33333333-3333-4333-8333-333333333333',
          offerId: '44444444-4444-4444-8444-444444444444',
          name: 'Стаканы',
          details: null,
          unitCode: 'шт',
          quantity: '3.000',
          price: '125.50',
          subtotal: '376.50',
        },
      ],
      total: '476.50',
    },
    {
      supplierId: '55555555-5555-4555-8555-555555555555',
      supplierName: 'Поставщик Б',
      pickup: 'Москва, склад 2',
      delivery: '50.00',
      supplyAt: null,
      terms: null,
      lines: [
        {
          itemId: '33333333-3333-4333-8333-333333333333',
          offerId: '66666666-6666-4666-8666-666666666666',
          name: 'Стаканы',
          details: null,
          unitCode: 'шт',
          quantity: '1.000',
          price: '250.00',
          subtotal: '250.00',
        },
      ],
      total: '300.00',
    },
  ],
  total: '776.50',
};

describe('planOrdersFromSnapshot', () => {
  it('groups orders by supplier and validates totals', () => {
    const plans = planOrdersFromSnapshot(snapshot, '776.50');
    expect(plans).toHaveLength(2);
    expect(plans.map((plan) => plan.supplierName)).toEqual(['Поставщик А', 'Поставщик Б']);
    expect(plans[0]?.total.toFixed(2)).toBe('476.50');
    expect(plans[1]?.lines[0]?.subtotal.toFixed(2)).toBe('250.00');
  });

  it('rejects a tampered snapshot total', () => {
    expect(() => planOrdersFromSnapshot({ ...snapshot, total: '100.00' }, '776.50')).toThrow(
      ApiError,
    );
    expect(() => planOrdersFromSnapshot(snapshot, '999.00')).toThrow(ApiError);
  });
});
