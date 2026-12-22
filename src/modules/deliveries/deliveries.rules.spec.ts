import { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import {
  buildRouteStops,
  computeOrderStatusFromParcels,
  computeRequestStatusFromOrders,
  validateParcelAllocation,
} from './deliveries.rules.js';

const LINE_ID = 'fbd672de-fb6e-497b-8c37-0105527fc335';

function allocationErrorOf(fn: () => void): ApiError {
  try {
    fn();
  } catch (error) {
    if (error instanceof ApiError) {
      return error;
    }
    throw error;
  }
  throw new Error('Expected ApiError');
}

describe('deliveries rules', () => {
  it('T17: rejects 2+2 out of 5 with 422 ALLOCATION_MISMATCH and accepts 2+3', () => {
    const lines = [{ id: LINE_ID, quantity: new Prisma.Decimal('5.000') }];

    const mismatch = allocationErrorOf(() =>
      validateParcelAllocation(lines, [
        { lines: [{ orderLineId: LINE_ID, quantity: '2.000' }] },
        { lines: [{ orderLineId: LINE_ID, quantity: '2.000' }] },
      ]),
    );
    expect(mismatch.getStatus()).toBe(422);
    expect((mismatch.getResponse() as { code: string }).code).toBe('ALLOCATION_MISMATCH');

    const valid = validateParcelAllocation(lines, [
      { lines: [{ orderLineId: LINE_ID, quantity: '2.000' }] },
      { lines: [{ orderLineId: LINE_ID, quantity: '3.000' }] },
    ]);
    expect(valid).toHaveLength(2);
    expect(valid[0]?.lines[0]?.quantity.toFixed(3)).toBe('2.000');
    expect(valid[1]?.lines[0]?.quantity.toFixed(3)).toBe('3.000');
  });

  it('rejects zero, foreign and duplicate lines inside one parcel', () => {
    const lines = [{ id: LINE_ID, quantity: new Prisma.Decimal('5.000') }];
    const cases = [
      [{ lines: [{ orderLineId: LINE_ID, quantity: '0' }] }],
      [{ lines: [{ orderLineId: '00000000-0000-4000-8000-000000000099', quantity: '5' }] }],
      [
        {
          lines: [
            { orderLineId: LINE_ID, quantity: '2' },
            { orderLineId: LINE_ID, quantity: '3' },
          ],
        },
      ],
      [{ lines: [] }],
    ];
    for (const parcels of cases) {
      const error = allocationErrorOf(() => validateParcelAllocation(lines, parcels));
      expect(error.getStatus()).toBe(422);
      expect((error.getResponse() as { code: string }).code).toBe('ALLOCATION_MISMATCH');
    }
  });

  it('T19: accepted + damaged parcels give PARTIAL and stay PARTIAL after issue resolution', () => {
    expect(computeOrderStatusFromParcels(['ACCEPTED', 'ISSUE'])).toBe('DELIVERED');
    expect(computeRequestStatusFromOrders([{ statuses: ['ACCEPTED', 'ISSUE'] }])).toBe('PARTIAL');
    expect(computeRequestStatusFromOrders([{ statuses: ['ACCEPTED', 'DELIVERED'] }])).toBe(
      'PARTIAL',
    );
  });

  it('T20: accepted first order with unpacked second order does not complete the request', () => {
    expect(computeRequestStatusFromOrders([{ statuses: ['ACCEPTED'] }, { statuses: [] }])).toBe(
      'PARTIAL',
    );
  });

  it('T21: all parcels of all orders accepted complete the request and the order', () => {
    expect(
      computeRequestStatusFromOrders([
        { statuses: ['ACCEPTED', 'ACCEPTED'] },
        { statuses: ['ACCEPTED'] },
      ]),
    ).toBe('COMPLETED');
    expect(computeOrderStatusFromParcels(['ACCEPTED', 'ACCEPTED'])).toBe('ACCEPTED');
  });

  it('sorts route stops by deadline, order number and pickup before delivery', () => {
    const deadline = new Date('2026-12-25T12:00:00.000Z');
    const later = new Date('2026-12-26T12:00:00.000Z');
    const stops = buildRouteStops([
      {
        orderId: 'order-b',
        deadline,
        serial: 2,
        pickup: 'Склад Б',
        destination: 'Зал Б',
        parcels: [{ id: 'p-b1', status: 'PREPARED' }],
      },
      {
        orderId: 'order-a',
        deadline,
        serial: 1,
        pickup: 'Склад А',
        destination: 'Зал А',
        parcels: [
          { id: 'p-a1', status: 'PREPARED' },
          { id: 'p-a2', status: 'PICKED_UP' },
        ],
      },
      {
        orderId: 'order-c',
        deadline: later,
        serial: 3,
        pickup: 'Склад В',
        destination: 'Зал В',
        parcels: [{ id: 'p-c1', status: 'PREPARED' }],
      },
    ]);
    expect(stops.map((stop) => `${stop.kind}:${stop.orderId}:${stop.parcelIds.join(',')}`)).toEqual(
      [
        'PICKUP:order-a:p-a1',
        'DELIVERY:order-a:p-a1,p-a2',
        'PICKUP:order-b:p-b1',
        'DELIVERY:order-b:p-b1',
        'PICKUP:order-c:p-c1',
        'DELIVERY:order-c:p-c1',
      ],
    );
  });
});
