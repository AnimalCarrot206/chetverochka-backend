import {
  assertExpiresAtValid,
  assertSupplyAtValid,
  isExpired,
  parseMoneyAmount,
  parseOfferLines,
} from './offers.rules.js';

describe('offers rules', () => {
  it('validates money strings and rejects zero price for offers', () => {
    expect(parseMoneyAmount('125.50', 'price', { allowZero: false }).toFixed(2)).toBe('125.50');
    expect(parseMoneyAmount('0', 'delivery', { allowZero: true }).toFixed(2)).toBe('0.00');
    expect(() => parseMoneyAmount('0', 'price', { allowZero: false })).toThrow();
    expect(() => parseMoneyAmount('-5.00', 'delivery', { allowZero: true })).toThrow();
  });

  it('checks expiresAt is in the future and not after deadline', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    const deadline = new Date('2026-12-25T10:00:00Z');
    expect(isExpired(new Date('2026-12-22T09:59:59Z'), now)).toBe(true);
    expect(() => {
      assertExpiresAtValid(new Date('2026-12-22T09:00:00Z'), now, deadline);
    }).toThrow();
    expect(() => {
      assertExpiresAtValid(new Date('2026-12-26T10:00:00Z'), now, deadline);
    }).toThrow();
    expect(() => {
      assertExpiresAtValid(new Date('2026-12-23T10:00:00Z'), now, deadline);
    }).not.toThrow();
  });

  it('rejects supplyAt later than deadline', () => {
    const now = new Date('2026-12-22T10:00:00Z');
    const deadline = new Date('2026-12-25T10:00:00Z');
    expect(() => {
      assertSupplyAtValid(new Date('2026-12-26T10:00:00Z'), now, deadline);
    }).toThrow();
    expect(() => {
      assertSupplyAtValid(new Date('2026-12-24T10:00:00Z'), now, deadline);
    }).not.toThrow();
  });

  it('rejects foreign and duplicate item lines', () => {
    const items = new Set(['item-1', 'item-2']);
    expect(
      parseOfferLines(
        [
          { itemId: 'item-1', price: '10.00' },
          { itemId: 'item-2', price: '20.00' },
        ],
        items,
      ),
    ).toHaveLength(2);
    expect(() => parseOfferLines([{ itemId: 'item-x', price: '10.00' }], items)).toThrow();
    expect(() =>
      parseOfferLines(
        [
          { itemId: 'item-1', price: '10.00' },
          { itemId: 'item-1', price: '11.00' },
        ],
        items,
      ),
    ).toThrow();
  });
});
