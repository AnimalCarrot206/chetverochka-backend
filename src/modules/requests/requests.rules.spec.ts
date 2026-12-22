import { parseRequestCsv, type CsvCatalog } from './requests.csv.js';
import { itemsMatch, parseQuantityValue } from './requests.views.js';

const catalog: CsvCatalog = {
  categories: [
    { id: 'cat-1', name: 'Посуда', active: true },
    { id: 'cat-2', name: 'Продукты', active: true },
    { id: 'cat-3', name: 'Архив', active: false },
  ],
  units: [
    { id: 'unit-1', code: 'шт', fractional: false, active: true },
    { id: 'unit-2', code: 'кг', fractional: true, active: true },
  ],
};

describe('request quantity rules', () => {
  it('rejects zero and fractional quantities for piece units', () => {
    expect(parseQuantityValue('0', false).ok).toBe(false);
    expect(parseQuantityValue('1.5', false).ok).toBe(false);
    expect(parseQuantityValue('0.125', false).ok).toBe(false);
    expect(parseQuantityValue('50', false).ok).toBe(true);
  });

  it('accepts fractional values up to three digits for fractional units', () => {
    const parsed = parseQuantityValue('0.125', true);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.toFixed(3)).toBe('0.125');
    }
    expect(parseQuantityValue('1,5', true, true).ok).toBe(true);
    expect(parseQuantityValue('1.2345', true).ok).toBe(false);
    expect(parseQuantityValue('-1', true).ok).toBe(false);
  });
});

describe('duplicate item matching', () => {
  it('compares productId with normalized details and name/unit/details without case or extra spaces', () => {
    expect(
      itemsMatch(
        { productId: 'p-1', name: 'Стаканы', unitId: 'u-1', details: 'Бумажные' },
        { productId: 'p-1', name: 'Другое имя', unitId: 'u-2', details: '  бумажные ' },
      ),
    ).toBe(true);
    expect(
      itemsMatch(
        { productId: null, name: '  Стаканы   бумажные ', unitId: 'u-1', details: 'Синие' },
        { productId: null, name: 'стаканы бумажные', unitId: 'u-1', details: ' синие ' },
      ),
    ).toBe(true);
    expect(
      itemsMatch(
        { productId: null, name: 'Стаканы', unitId: 'u-1', details: 'Синие' },
        { productId: null, name: 'Стаканы', unitId: 'u-2', details: 'Синие' },
      ),
    ).toBe(false);
  });
});

describe('CSV import parser', () => {
  it('parses BOM, semicolon delimiter and decimal comma', () => {
    const csv =
      '\uFEFFname;category;unitCode;quantity;details\r\nСтаканы;Посуда;шт;50;Бумажные\r\nСахар;продукты;КГ;1,5;Белый\r\n';
    const result = parseRequestCsv(csv, catalog);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.items).toHaveLength(2);
      expect(result.items[0]?.categoryId).toBe('cat-1');
      expect(result.items[0]?.quantity.toFixed(3)).toBe('50.000');
      expect(result.items[1]?.unitId).toBe('unit-2');
      expect(result.items[1]?.quantity.toFixed(3)).toBe('1.500');
    }
  });

  it('reports row and column for a single invalid row', () => {
    const csv = [
      'name;category;unitCode;quantity;details',
      'Стаканы;Посуда;шт;50;Бумажные',
      'Салфетки;Посуда;шт;1.5;Белые',
    ].join('\n');
    const result = parseRequestCsv(csv, catalog);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toHaveLength(1);
      expect(result.errors[0]).toMatchObject({ row: 3, column: 'quantity' });
    }
  });

  it('rejects too many rows and wrong header', () => {
    const tooMany = [
      'name;category;unitCode;quantity;details',
      ...Array.from({ length: 501 }, () => 'Стаканы;Посуда;шт;1;'),
    ].join('\n');
    const tooManyResult = parseRequestCsv(tooMany, catalog);
    expect(tooManyResult.ok).toBe(false);
    if (!tooManyResult.ok) {
      expect(tooManyResult.errors[0]?.row).toBe(502);
    }
    const checked = parseRequestCsv('wrong;header', catalog);
    expect(checked.ok).toBe(false);
    if (!checked.ok) {
      expect(checked.errors[0]).toMatchObject({ row: 1, column: 'header' });
    }
  });
});
