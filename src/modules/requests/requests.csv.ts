import { parse } from 'csv-parse/sync';
import type { Prisma } from '../../generated/prisma/client.js';
import { ApiError } from '../../common/errors/api-error.js';
import { normalizeNullableText, parseQuantityValue } from './requests.views.js';

export const CSV_MAX_BYTES = 1024 * 1024;
export const CSV_MAX_ROWS = 500;
export const CSV_HEADER = ['name', 'category', 'unitCode', 'quantity', 'details'] as const;

export interface UploadedCsvFile {
  originalname?: string;
  mimetype?: string;
  size: number;
  buffer: Buffer;
}

export interface CsvFieldError {
  field: string;
  column: string;
  row: number;
  reason: string;
}

export interface CsvCatalogCategory {
  id: string;
  name: string;
  active: boolean;
}

export interface CsvCatalogUnit {
  id: string;
  code: string;
  fractional: boolean;
  active: boolean;
}

export interface CsvCatalog {
  categories: readonly CsvCatalogCategory[];
  units: readonly CsvCatalogUnit[];
}

export interface CsvResolvedItem {
  row: number;
  name: string;
  categoryId: string;
  unitId: string;
  quantity: Prisma.Decimal;
  details: string | null;
}

export type CsvParseResult =
  { ok: true; items: CsvResolvedItem[] } | { ok: false; errors: CsvFieldError[] };

function normalizeKey(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

function parseRecords(text: string): string[][] | null {
  try {
    const records: unknown = parse(text, {
      bom: true,
      delimiter: ';',
      relax_column_count: true,
      skip_empty_lines: false,
      trim: false,
    });
    if (!Array.isArray(records)) {
      return null;
    }
    return records.map((record: unknown) =>
      Array.isArray(record) ? record.map((cell: unknown) => String(cell)) : [],
    );
  } catch {
    return null;
  }
}

export function parseRequestCsv(text: string, catalog: CsvCatalog): CsvParseResult {
  const records = parseRecords(text);
  if (records === null || records.length === 0) {
    return {
      ok: false,
      errors: [{ field: 'file', column: 'file', row: 1, reason: 'Не удалось разобрать CSV-файл' }],
    };
  }

  const header = records[0] ?? [];
  const headerOk =
    header.length === CSV_HEADER.length &&
    CSV_HEADER.every((expected, index) => (header[index] ?? '').trim() === expected);
  if (!headerOk) {
    return {
      ok: false,
      errors: [
        {
          field: 'header',
          column: 'header',
          row: 1,
          reason: `Ожидается заголовок ${CSV_HEADER.join(';')}`,
        },
      ],
    };
  }

  const categoryByName = new Map<string, CsvCatalogCategory>();
  for (const category of catalog.categories) {
    if (category.active) {
      categoryByName.set(normalizeKey(category.name), category);
    }
  }
  const unitByCode = new Map<string, CsvCatalogUnit>();
  for (const unit of catalog.units) {
    if (unit.active) {
      unitByCode.set(unit.code.trim().toLowerCase(), unit);
    }
  }

  const errors: CsvFieldError[] = [];
  const items: CsvResolvedItem[] = [];
  let dataRowCount = 0;

  for (let index = 1; index < records.length; index += 1) {
    const cells = records[index] ?? [];
    const row = index + 1;
    if (cells.length === 1 && (cells[0] ?? '').trim() === '') {
      continue;
    }
    if (cells.length === 0 || (cells.length === 1 && (cells[0] ?? '') === '')) {
      continue;
    }
    dataRowCount += 1;
    if (dataRowCount > CSV_MAX_ROWS) {
      errors.push({
        field: 'file',
        column: 'file',
        row,
        reason: `В файле может быть не более ${CSV_MAX_ROWS} строк`,
      });
      break;
    }
    if (cells.length !== CSV_HEADER.length) {
      errors.push({
        field: 'columns',
        column: 'columns',
        row,
        reason: `Ожидается ${CSV_HEADER.length} колонок, получено ${cells.length}`,
      });
      continue;
    }

    const rawName = cells[0] ?? '';
    const rawCategory = cells[1] ?? '';
    const rawUnitCode = cells[2] ?? '';
    const rawQuantity = cells[3] ?? '';
    const rawDetails = cells[4] ?? '';
    const name = rawName.trim();
    const categoryName = rawCategory.trim();
    const unitCode = rawUnitCode.trim();
    const quantityRaw = rawQuantity.trim();
    const details = normalizeNullableText(rawDetails);

    let rowOk = true;
    if (name === '') {
      errors.push({ field: 'name', column: 'name', row, reason: 'Укажите название позиции' });
      rowOk = false;
    } else if (name.length > 255) {
      errors.push({
        field: 'name',
        column: 'name',
        row,
        reason: 'Название не может быть длиннее 255 символов',
      });
      rowOk = false;
    }

    const category = categoryByName.get(normalizeKey(categoryName));
    if (categoryName === '' || category === undefined) {
      errors.push({
        field: 'category',
        column: 'category',
        row,
        reason: 'Категория не найдена среди активных категорий',
      });
      rowOk = false;
    }

    const unit = unitByCode.get(unitCode.toLowerCase());
    if (unitCode === '' || unit === undefined) {
      errors.push({
        field: 'unitCode',
        column: 'unitCode',
        row,
        reason: 'Единица измерения не найдена среди активных единиц',
      });
      rowOk = false;
    }

    let quantity: Prisma.Decimal | null = null;
    if (unit !== undefined) {
      const parsed = parseQuantityValue(quantityRaw, unit.fractional, true);
      if (!parsed.ok) {
        errors.push({ field: 'quantity', column: 'quantity', row, reason: parsed.reason });
        rowOk = false;
      } else {
        quantity = parsed.value;
      }
    } else if (quantityRaw === '') {
      errors.push({
        field: 'quantity',
        column: 'quantity',
        row,
        reason: 'Укажите количество',
      });
      rowOk = false;
    }

    if (details !== null && details.length > 1000) {
      errors.push({
        field: 'details',
        column: 'details',
        row,
        reason: 'Характеристики не могут быть длиннее 1000 символов',
      });
      rowOk = false;
    }

    if (rowOk && category !== undefined && unit !== undefined && quantity !== null) {
      items.push({
        row,
        name,
        categoryId: category.id,
        unitId: unit.id,
        quantity,
        details,
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, items };
}

export function invalidCsvError(errors: readonly CsvFieldError[]): ApiError {
  const first = errors[0];
  const message =
    first === undefined
      ? 'Файл CSV содержит ошибки'
      : `Ошибка CSV: строка ${first.row}, колонка ${first.column}: ${first.reason}`;
  return new ApiError(400, 'INVALID_CSV', message, { details: { fields: errors } });
}
