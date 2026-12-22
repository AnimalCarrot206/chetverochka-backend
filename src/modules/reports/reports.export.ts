import ExcelJS from 'exceljs';
import type { RequestStatus } from '../../generated/prisma/client.js';

export interface ReportRowExport {
  number: string;
  eventName: string;
  title: string;
  status: RequestStatus;
  createdAt: Date;
  deadline: Date;
  organizerName: string;
  purchaserName: string | null;
  budgetLimit: string;
  committed: string;
  paid: string;
  remainingToPay: string;
  acceptedAt: Date | null;
}

export interface ReportTotalsExport {
  budgetLimit: string;
  committed: string;
  paid: string;
  remainingToPay: string;
}

export const REPORT_CSV_HEADERS = [
  'Номер',
  'Мероприятие',
  'Заявка',
  'Статус',
  'Создана',
  'Срок поставки',
  'Организатор',
  'Закупщик',
  'Лимит',
  'Обязательства',
  'Оплачено',
  'Остаток к оплате',
  'Дата приёмки',
] as const;

/**
 * Нейтрализует пользовательские строки, которые Excel/Calc могут принять за формулу.
 * Опасные символы после ведущих пробелов: = + - @, табуляция и переводы строк.
 */
export function neutralizeCsvFormula(value: string): string {
  const withoutLeadingSpaces = value.replace(/^[ \u00a0]+/, '');
  if (/^[=+\-@\t\r\n]/.test(withoutLeadingSpaces) || /^[\t\r\n]/.test(value)) {
    return `'${value}`;
  }
  return value;
}

function csvCell(value: string): string {
  const safe = neutralizeCsvFormula(value);
  if (/[;"\r\n]/.test(safe)) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function buildReportsCsv(
  rows: readonly ReportRowExport[],
  totals: ReportTotalsExport,
): string {
  const lines: string[] = [];
  lines.push(REPORT_CSV_HEADERS.map(csvCell).join(';'));
  for (const row of rows) {
    lines.push(
      [
        row.number,
        row.eventName,
        row.title,
        row.status,
        row.createdAt.toISOString(),
        row.deadline.toISOString(),
        row.organizerName,
        row.purchaserName ?? '',
        row.budgetLimit,
        row.committed,
        row.paid,
        row.remainingToPay,
        row.acceptedAt === null ? '' : row.acceptedAt.toISOString(),
      ]
        .map(csvCell)
        .join(';'),
    );
  }
  lines.push(
    [
      'ИТОГО',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      totals.budgetLimit,
      totals.committed,
      totals.paid,
      totals.remainingToPay,
      '',
    ]
      .map(csvCell)
      .join(';'),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function moneyCell(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function buildReportsXlsx(
  rows: readonly ReportRowExport[],
  totals: ReportTotalsExport,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Заявки');
  sheet.columns = REPORT_CSV_HEADERS.map((header, index) => ({
    header,
    key: `col${index}`,
    width: index === 1 || index === 2 ? 32 : 18,
  }));
  for (const row of rows) {
    const added = sheet.addRow([
      row.number,
      row.eventName,
      row.title,
      row.status,
      row.createdAt.toISOString(),
      row.deadline.toISOString(),
      row.organizerName,
      row.purchaserName ?? '',
      moneyCell(row.budgetLimit),
      moneyCell(row.committed),
      moneyCell(row.paid),
      moneyCell(row.remainingToPay),
      row.acceptedAt === null ? '' : row.acceptedAt.toISOString(),
    ]);
    // Пользовательские строки записываются как текст, суммы — как числа с 2 знаками.
    const textValues: readonly string[] = [
      row.number,
      row.eventName,
      row.title,
      row.status,
      row.createdAt.toISOString(),
      row.deadline.toISOString(),
      row.organizerName,
      row.purchaserName ?? '',
      '',
      '',
      '',
      '',
      row.acceptedAt === null ? '' : row.acceptedAt.toISOString(),
    ];
    for (const col of [1, 2, 3, 4, 5, 6, 7, 8, 13]) {
      const cell = added.getCell(col);
      cell.numFmt = '@';
      cell.value = textValues[col - 1] ?? '';
    }
    for (const col of [9, 10, 11, 12]) {
      added.getCell(col).numFmt = '#,##0.00';
    }
  }
  const totalRow = sheet.addRow([
    'ИТОГО',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    moneyCell(totals.budgetLimit),
    moneyCell(totals.committed),
    moneyCell(totals.paid),
    moneyCell(totals.remainingToPay),
    '',
  ]);
  totalRow.font = { bold: true };
  for (const col of [1, 2, 3, 4, 5, 6, 7, 8, 13]) {
    const cell = totalRow.getCell(col);
    cell.numFmt = '@';
    cell.value = col === 1 ? 'ИТОГО' : '';
  }
  totalRow.getCell(9).numFmt = '#,##0.00';
  totalRow.getCell(10).numFmt = '#,##0.00';
  totalRow.getCell(11).numFmt = '#,##0.00';
  totalRow.getCell(12).numFmt = '#,##0.00';

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}
