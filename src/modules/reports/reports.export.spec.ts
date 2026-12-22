import ExcelJS from 'exceljs';
import { parse } from 'csv-parse/sync';
import {
  buildReportsCsv,
  buildReportsXlsx,
  neutralizeCsvFormula,
  REPORT_CSV_HEADERS,
  type ReportRowExport,
  type ReportTotalsExport,
} from './reports.export.js';

const ROWS: readonly ReportRowExport[] = [
  {
    number: 'REQ-000002',
    eventName: '=SUM(A1:A2)',
    title: ' +1+1',
    status: 'COMPLETED',
    createdAt: new Date('2026-03-01T10:00:00.000Z'),
    deadline: new Date('2026-03-10T10:00:00.000Z'),
    organizerName: '-2+3',
    purchaserName: '@cmd|calc',
    budgetLimit: '10000.00',
    committed: '936.50',
    paid: '600.00',
    remainingToPay: '336.50',
    acceptedAt: new Date('2026-03-09T12:00:00.000Z'),
  },
  {
    number: 'REQ-000001',
    eventName: 'Конференция',
    title: '\t=1+1',
    status: 'ORDERED',
    createdAt: new Date('2026-02-01T10:00:00.000Z'),
    deadline: new Date('2026-02-10T10:00:00.000Z'),
    organizerName: 'Анна Организатор',
    purchaserName: null,
    budgetLimit: '5000.25',
    committed: '1000.10',
    paid: '0.00',
    remainingToPay: '1000.10',
    acceptedAt: null,
  },
];

const TOTALS: ReportTotalsExport = {
  budgetLimit: '15000.25',
  committed: '1936.60',
  paid: '600.00',
  remainingToPay: '1336.60',
};

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  const copy = new Uint8Array(buffer.byteLength);
  copy.set(buffer);
  return copy.buffer;
}

describe('reports export (T24)', () => {
  it('neutralizes formula triggers after leading spaces and control characters', () => {
    expect(neutralizeCsvFormula('=SUM(A1:A2)')).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula(' +1+1')).toBe("' +1+1");
    expect(neutralizeCsvFormula('-2+3')).toBe("'-2+3");
    expect(neutralizeCsvFormula('@cmd')).toBe("'@cmd");
    expect(neutralizeCsvFormula('\t=1')).toBe("'\t=1");
    expect(neutralizeCsvFormula('\n=1')).toBe("'\n=1");
    expect(neutralizeCsvFormula(' \u00a0=1')).toBe("' \u00a0=1");
    expect(neutralizeCsvFormula('Обычный текст')).toBe('Обычный текст');
    expect(neutralizeCsvFormula('100.00')).toBe('100.00');
  });

  it('builds CSV with UTF-8 BOM, semicolon delimiter, Russian headers and totals', () => {
    const csv = buildReportsCsv(ROWS, TOTALS);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(REPORT_CSV_HEADERS[0]).toBe('Номер');
    expect(REPORT_CSV_HEADERS).toContain('Остаток к оплате');

    const records = parse(csv, {
      bom: true,
      delimiter: ';',
      relax_column_count: false,
    });
    expect(records).toHaveLength(ROWS.length + 2);
    expect(records[0]).toEqual([...REPORT_CSV_HEADERS]);
    const first = records[1] ?? [];
    expect(first[0]).toBe('REQ-000002');
    expect(first[1]).toBe("'=SUM(A1:A2)");
    expect(first[2]).toBe("' +1+1");
    expect(first[6]).toBe("'-2+3");
    expect(first[7]).toBe("'@cmd|calc");
    expect(first[8]).toBe('10000.00');
    expect(first[9]).toBe('936.50');
    expect(first[10]).toBe('600.00');
    expect(first[11]).toBe('336.50');
    const second = records[2] ?? [];
    expect(second[3]).toBe('ORDERED');
    expect(second[7]).toBe('');
    expect(second[12]).toBe('');
    const total = records[3] ?? [];
    expect(total[0]).toBe('ИТОГО');
    expect(total.slice(8, 12)).toEqual([
      TOTALS.budgetLimit,
      TOTALS.committed,
      TOTALS.paid,
      TOTALS.remainingToPay,
    ]);
  });

  it('builds XLSX where sums are numeric with 2-decimal format and user strings are text', async () => {
    const buffer = await buildReportsXlsx(ROWS, TOTALS);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(toArrayBuffer(buffer));
    const sheet = workbook.getWorksheet('Заявки');
    expect(sheet).toBeDefined();
    if (sheet === undefined) return;

    expect(sheet.getRow(1).getCell(1).value).toBe('Номер');
    const first = sheet.getRow(2);
    const formulaAsText = first.getCell(2);
    expect(formulaAsText.value).toBe('=SUM(A1:A2)');
    expect(typeof formulaAsText.value).toBe('string');
    expect(formulaAsText.numFmt).toBe('@');
    expect(first.getCell(3).value).toBe(' +1+1');
    expect(first.getCell(4).value).toBe('COMPLETED');
    expect(first.getCell(8).value).toBe('@cmd|calc');
    for (const col of [9, 10, 11, 12]) {
      const cell = first.getCell(col);
      expect(typeof cell.value).toBe('number');
      expect(cell.numFmt).toBe('#,##0.00');
    }
    expect(first.getCell(9).value).toBe(10000);
    expect(first.getCell(10).value).toBe(936.5);
    expect(first.getCell(11).value).toBe(600);
    expect(first.getCell(12).value).toBe(336.5);

    const second = sheet.getRow(3);
    expect(second.getCell(8).value).toBe('');
    expect(second.getCell(12).value).toBe(1000.1);

    const totalRow = sheet.getRow(4);
    expect(totalRow.getCell(1).value).toBe('ИТОГО');
    expect(totalRow.getCell(9).value).toBe(15000.25);
    expect(totalRow.getCell(10).value).toBe(1936.6);
    expect(totalRow.getCell(11).value).toBe(600);
    expect(totalRow.getCell(12).value).toBe(1336.6);
    expect(totalRow.getCell(9).numFmt).toBe('#,##0.00');
  });

  it('totals in CSV and XLSX match the screen totals', async () => {
    const csv = buildReportsCsv(ROWS, TOTALS);
    const csvRecords = parse(csv, { bom: true, delimiter: ';' });
    const csvTotal = csvRecords[csvRecords.length - 1] ?? [];
    const csvSums = csvTotal.slice(8, 12).map((value) => Number(value));

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(toArrayBuffer(await buildReportsXlsx(ROWS, TOTALS)));
    const sheet = workbook.getWorksheet('Заявки');
    if (sheet === undefined) throw new Error('Worksheet is missing');
    const lastRow = sheet.getRow(sheet.rowCount);
    const xlsxSums = [9, 10, 11, 12].map((col) => {
      const value = lastRow.getCell(col).value;
      expect(typeof value).toBe('number');
      return value as number;
    });

    const expected = [
      Number(TOTALS.budgetLimit),
      Number(TOTALS.committed),
      Number(TOTALS.paid),
      Number(TOTALS.remainingToPay),
    ];
    expect(csvSums).toEqual(expected);
    expect(xlsxSums).toEqual(expected);

    const sumMoney = (col: 8 | 9 | 10 | 11): number =>
      ROWS.reduce((sum, row) => {
        const values = [row.budgetLimit, row.committed, row.paid, row.remainingToPay];
        return sum + Number(values[col - 8]);
      }, 0);
    expect(sumMoney(8)).toBeCloseTo(expected[0] ?? 0, 2);
    expect(sumMoney(9)).toBeCloseTo(expected[1] ?? 0, 2);
    expect(sumMoney(10)).toBeCloseTo(expected[2] ?? 0, 2);
    expect(sumMoney(11)).toBeCloseTo(expected[3] ?? 0, 2);
  });
});
