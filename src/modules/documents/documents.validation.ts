import { ApiError } from '../../common/errors/api-error.js';

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const XLSX_MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024;
export const XLSX_MAX_ENTRIES = 2000;

export type ValidatedDocumentType = 'pdf' | 'png' | 'jpeg' | 'csv' | 'xlsx';

export interface ValidatedDocument {
  type: ValidatedDocumentType;
  mime: string;
  name: string;
}

const MIME_BY_TYPE: Record<ValidatedDocumentType, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpeg: 'image/jpeg',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

const MIME_ALIASES: Record<string, ValidatedDocumentType[]> = {
  'application/pdf': ['pdf'],
  'image/png': ['png'],
  'image/jpeg': ['jpeg'],
  'image/jpg': ['jpeg'],
  'text/csv': ['csv'],
  'application/csv': ['csv'],
  'text/plain': ['csv'],
  'application/vnd.ms-excel': ['csv'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['xlsx'],
};

const TYPE_BY_EXTENSION: Record<string, ValidatedDocumentType> = {
  '.pdf': 'pdf',
  '.png': 'png',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.csv': 'csv',
  '.xlsx': 'xlsx',
};

export function sanitizeOriginalName(raw: string | undefined): string {
  const source = raw ?? '';
  const base = source.split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replaceAll(/\p{Cc}/gu, '')
    .trim()
    .slice(0, 255);
  return cleaned === '' ? 'file' : cleaned;
}

function extensionOf(name: string): string {
  const index = name.lastIndexOf('.');
  return index <= 0 ? '' : name.slice(index).toLowerCase();
}

function startsWithBytes(buffer: Buffer, signature: readonly number[]): boolean {
  if (buffer.length < signature.length) {
    return false;
  }
  return signature.every((byte, index) => buffer[index] === byte);
}

function validateZipContainer(buffer: Buffer): boolean {
  if (!startsWithBytes(buffer, [0x50, 0x4b, 0x03, 0x04])) {
    return false;
  }
  const eocdSignature = 0x06054b50;
  let eocd = -1;
  const minEocd = Math.max(0, buffer.length - 65_557);
  for (let index = buffer.length - 22; index >= minEocd; index -= 1) {
    if (buffer.readUInt32LE(index) === eocdSignature) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) {
    return false;
  }
  const entryCount = buffer.readUInt16LE(eocd + 10);
  const centralSize = buffer.readUInt32LE(eocd + 12);
  const centralOffset = buffer.readUInt32LE(eocd + 16);
  if (entryCount === 0 || entryCount > XLSX_MAX_ENTRIES) {
    return false;
  }
  if (centralOffset + centralSize > buffer.length) {
    return false;
  }
  let cursor = centralOffset;
  let totalUncompressed = 0;
  let hasWorkbook = false;
  let hasContentTypes = false;
  for (let entry = 0; entry < entryCount; entry += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== 0x02014b50) {
      return false;
    }
    const uncompressed = buffer.readUInt32LE(cursor + 24);
    const nameLength = buffer.readUInt16LE(cursor + 28);
    const extraLength = buffer.readUInt16LE(cursor + 30);
    const commentLength = buffer.readUInt16LE(cursor + 32);
    const next = cursor + 46 + nameLength + extraLength + commentLength;
    if (next > buffer.length) {
      return false;
    }
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    const lower = name.toLowerCase();
    if (lower.includes('vbaproject') || lower.includes('vbadata')) {
      return false;
    }
    if (name.includes('..') || name.startsWith('/') || name.startsWith('\\')) {
      return false;
    }
    totalUncompressed += uncompressed;
    if (totalUncompressed > XLSX_MAX_UNCOMPRESSED_BYTES) {
      return false;
    }
    if (lower === 'xl/workbook.xml') {
      hasWorkbook = true;
    }
    if (lower === '[content_types].xml') {
      hasContentTypes = true;
    }
    cursor = next;
  }
  if (!hasWorkbook || !hasContentTypes) {
    return false;
  }
  const text = buffer.toString('utf8');
  if (text.includes('macroEnabled') || text.includes('vbaProject')) {
    return false;
  }
  return true;
}

function isValidUtf8Csv(buffer: Buffer): boolean {
  if (buffer.length === 0 || buffer.includes(0)) {
    return false;
  }
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return text.trim() !== '';
  } catch {
    return false;
  }
}

function contentMatches(type: ValidatedDocumentType, buffer: Buffer): boolean {
  switch (type) {
    case 'pdf':
      return buffer.subarray(0, 5).toString('latin1') === '%PDF-';
    case 'png':
      return startsWithBytes(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'jpeg':
      return startsWithBytes(buffer, [0xff, 0xd8, 0xff]);
    case 'csv':
      return isValidUtf8Csv(buffer);
    case 'xlsx':
      return validateZipContainer(buffer);
  }
}

export function validateDocumentFile(input: {
  name: string | undefined;
  mimeType: string | undefined;
  buffer: Buffer;
}): ValidatedDocument {
  const name = sanitizeOriginalName(input.name);
  const extension = extensionOf(name);
  const extensionType = TYPE_BY_EXTENSION[extension];
  const normalizedMime = (input.mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  const mimeTypes = MIME_ALIASES[normalizedMime] ?? [];
  if (extensionType === undefined || mimeTypes.length === 0 || !mimeTypes.includes(extensionType)) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE');
  }
  if (!contentMatches(extensionType, input.buffer)) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE');
  }
  return { type: extensionType, mime: MIME_BY_TYPE[extensionType], name };
}
