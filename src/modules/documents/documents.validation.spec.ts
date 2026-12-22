import { ApiError } from '../../common/errors/api-error.js';
import { buildReportsXlsx } from '../reports/reports.export.js';
import {
  DOCUMENT_MAX_BYTES,
  sanitizeOriginalName,
  validateDocumentFile,
} from './documents.validation.js';

const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'latin1');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const CSV = Buffer.from('\uFEFFname;quantity\nСтаканы;10\n', 'utf8');

async function xlsx(): Promise<Buffer> {
  return buildReportsXlsx([], {
    budgetLimit: '0.00',
    committed: '0.00',
    paid: '0.00',
    remainingToPay: '0.00',
  });
}

function expectUnsupported(fn: () => unknown): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ApiError);
  const apiError = caught as ApiError;
  expect(apiError.getStatus()).toBe(415);
  expect((apiError.getResponse() as { code?: string }).code).toBe('UNSUPPORTED_MEDIA_TYPE');
}

describe('documents validation (T27)', () => {
  it('accepts PDF, PNG, JPEG, CSV and XLSX by signature and extension', async () => {
    expect(DOCUMENT_MAX_BYTES).toBe(10 * 1024 * 1024);
    expect(
      validateDocumentFile({
        name: 'Договор.pdf',
        mimeType: 'application/pdf',
        buffer: PDF,
      }),
    ).toEqual({ type: 'pdf', mime: 'application/pdf', name: 'Договор.pdf' });
    expect(
      validateDocumentFile({
        name: 'photo.png',
        mimeType: 'image/png',
        buffer: PNG,
      }),
    ).toEqual({ type: 'png', mime: 'image/png', name: 'photo.png' });
    expect(
      validateDocumentFile({
        name: 'photo.JPEG',
        mimeType: 'image/jpeg',
        buffer: JPEG,
      }),
    ).toEqual({ type: 'jpeg', mime: 'image/jpeg', name: 'photo.JPEG' });
    expect(
      validateDocumentFile({
        name: 'items.csv',
        mimeType: 'text/csv; charset=utf-8',
        buffer: CSV,
      }),
    ).toEqual({ type: 'csv', mime: 'text/csv', name: 'items.csv' });
    const workbook = await xlsx();
    expect(
      validateDocumentFile({
        name: 'report.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: workbook,
      }),
    ).toEqual({
      type: 'xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      name: 'report.xlsx',
    });
  });

  it('rejects executables, HTML, SVG and unsupported extensions', () => {
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'virus.exe',
        mimeType: 'application/octet-stream',
        buffer: Buffer.from('MZ\u0090\u0000\u0003', 'latin1'),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'page.html',
        mimeType: 'text/html',
        buffer: Buffer.from('<html><script>alert(1)</script></html>'),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'image.svg',
        mimeType: 'image/svg+xml',
        buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'script.js',
        mimeType: 'text/plain',
        buffer: Buffer.from('alert(1)'),
      }),
    );
  });

  it('rejects extension/mime mismatch and spoofed signatures', () => {
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'document.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('<html>not a pdf</html>'),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'document.png',
        mimeType: 'image/png',
        buffer: JPEG,
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'document.xlsx',
        mimeType: 'text/csv',
        buffer: CSV,
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'document.exe',
        mimeType: 'application/pdf',
        buffer: PDF,
      }),
    );
  });

  it('rejects invalid UTF-8 CSV, empty CSV and binary content', () => {
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'broken.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from([0xff, 0xfe, 0x00, 0x41]),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'empty.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('   \r\n  '),
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'nulls.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from('a;b\u0000c', 'utf8'),
      }),
    );
  });

  it('rejects ZIP archives that are not XLSX and workbooks with macros', async () => {
    const workbook = await xlsx();
    const withMacro = Buffer.concat([workbook, Buffer.from('vbaProject.bin', 'utf8')]);
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'macro.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: withMacro,
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'macro.xlsm',
        mimeType: 'application/vnd.ms-excel.sheet.macroEnabled.12',
        buffer: workbook,
      }),
    );
    const truncated = workbook.subarray(0, Math.floor(workbook.length / 2));
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'truncated.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: truncated,
      }),
    );
    expectUnsupported(() =>
      validateDocumentFile({
        name: 'plain.zip',
        mimeType: 'application/zip',
        buffer: workbook,
      }),
    );
  });

  it('sanitizes original names: strips paths and control characters', () => {
    expect(sanitizeOriginalName('C:\\Users\\evil\\..\\..\\Договор.pdf')).toBe('Договор.pdf');
    expect(sanitizeOriginalName('/etc/passwd')).toBe('passwd');
    expect(sanitizeOriginalName('bad\u0000\u001fname.csv')).toBe('badname.csv');
    expect(sanitizeOriginalName('   ')).toBe('file');
    expect(sanitizeOriginalName(undefined)).toBe('file');
    expect(sanitizeOriginalName(`${'a'.repeat(300)}.pdf`)).toHaveLength(255);
  });
});
