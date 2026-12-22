export const APP_ENV = Symbol('APP_ENV');

export type NodeEnv = 'development' | 'test' | 'production';
export type LogLevel = 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';

export interface AppEnv {
  nodeEnv: NodeEnv;
  appOrigin: string;
  port: number;
  databaseUrl: string;
  jwtAccessSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  accessTtlSeconds: number;
  refreshTtlSeconds: number;
  cookieSecure: boolean;
  smtpHost: string;
  smtpPort: number;
  mailFrom: string;
  uploadDir: string;
  maxUploadBytes: number;
  demoSeed: boolean;
  demoPassword: string | undefined;
  logLevel: LogLevel;
}

export class EnvValidationError extends Error {
  constructor(
    readonly variables: string[],
    message: string,
  ) {
    super(message);
    this.name = 'EnvValidationError';
  }
}

const NODE_ENVS: readonly NodeEnv[] = ['development', 'test', 'production'];
const LOG_LEVELS: readonly LogLevel[] = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
];

function parseBoolean(
  value: string | undefined,
  fallback: boolean,
  name: string,
  errors: string[],
): boolean {
  if (value === undefined || value === '') {
    return fallback;
  }
  if (value === 'true') {
    return true;
  }
  if (value === 'false') {
    return false;
  }
  errors.push(`${name}: expected true or false`);
  return fallback;
}

function parseInteger(
  value: string | undefined,
  fallback: number,
  name: string,
  min: number,
  max: number,
  errors: string[],
): number {
  if (value === undefined || value === '') {
    return fallback;
  }
  if (!/^\d+$/.test(value)) {
    errors.push(`${name}: expected an integer`);
    return fallback;
  }
  const parsed = Number.parseInt(value, 10);
  if (parsed < min || parsed > max) {
    errors.push(`${name}: expected a value from ${min} to ${max}`);
    return fallback;
  }
  return parsed;
}

function requireString(source: NodeJS.ProcessEnv, name: string, missing: string[]): string {
  const value = source[name]?.trim() ?? '';
  if (value === '') {
    missing.push(name);
    return '';
  }
  return value;
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): AppEnv {
  const errors: string[] = [];
  const missing: string[] = [];

  const nodeEnvRaw = source.NODE_ENV ?? 'development';
  if (!NODE_ENVS.includes(nodeEnvRaw as NodeEnv)) {
    errors.push('NODE_ENV: expected development, test or production');
  }
  const nodeEnv = NODE_ENVS.includes(nodeEnvRaw as NodeEnv)
    ? (nodeEnvRaw as NodeEnv)
    : 'development';

  const appOriginRaw = requireString(source, 'APP_ORIGIN', missing);
  let appOrigin = appOriginRaw;
  if (appOriginRaw !== '') {
    try {
      const parsed = new URL(appOriginRaw);
      if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        parsed.pathname !== '/' ||
        parsed.search !== '' ||
        parsed.hash !== ''
      ) {
        errors.push('APP_ORIGIN: expected an origin without path, query or hash');
      } else {
        appOrigin = parsed.origin;
      }
    } catch {
      errors.push('APP_ORIGIN: expected a valid URL');
    }
  }

  const port = parseInteger(source.PORT, 3000, 'PORT', 1, 65535, errors);
  const databaseUrl = requireString(source, 'DATABASE_URL', missing);
  if (databaseUrl !== '' && !/^postgres(ql)?:\/\//.test(databaseUrl)) {
    errors.push('DATABASE_URL: expected a postgresql:// URL');
  }

  const jwtAccessSecret = source.JWT_ACCESS_SECRET ?? '';
  if (jwtAccessSecret === '') {
    missing.push('JWT_ACCESS_SECRET');
  } else if (Buffer.byteLength(jwtAccessSecret, 'utf8') < 32) {
    errors.push('JWT_ACCESS_SECRET: expected at least 32 bytes');
  }

  const jwtIssuer = requireString(source, 'JWT_ISSUER', missing);
  const jwtAudience = requireString(source, 'JWT_AUDIENCE', missing);
  const accessTtlSeconds = parseInteger(
    source.ACCESS_TTL_SECONDS,
    900,
    'ACCESS_TTL_SECONDS',
    1,
    86_400,
    errors,
  );
  const refreshTtlSeconds = parseInteger(
    source.REFRESH_TTL_SECONDS,
    604_800,
    'REFRESH_TTL_SECONDS',
    1,
    31_536_000,
    errors,
  );
  const cookieSecure = parseBoolean(source.COOKIE_SECURE, false, 'COOKIE_SECURE', errors);

  const smtpHost = requireString(source, 'SMTP_HOST', missing);
  const smtpPort = parseInteger(source.SMTP_PORT, 1025, 'SMTP_PORT', 1, 65535, errors);
  const mailFrom = requireString(source, 'MAIL_FROM', missing);
  if (mailFrom !== '' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailFrom)) {
    errors.push('MAIL_FROM: expected an email address');
  }

  const uploadDir = requireString(source, 'UPLOAD_DIR', missing);
  const maxUploadBytes = parseInteger(
    source.MAX_UPLOAD_BYTES,
    10_485_760,
    'MAX_UPLOAD_BYTES',
    1,
    1_073_741_824,
    errors,
  );
  const demoSeed = parseBoolean(source.DEMO_SEED, false, 'DEMO_SEED', errors);

  const demoPasswordRaw = source.DEMO_PASSWORD ?? '';
  if (demoSeed) {
    if (demoPasswordRaw === '') {
      missing.push('DEMO_PASSWORD');
    } else if (demoPasswordRaw.length < 12 || demoPasswordRaw.length > 128) {
      errors.push('DEMO_PASSWORD: expected from 12 to 128 characters');
    } else if (demoPasswordRaw === jwtAccessSecret) {
      errors.push('DEMO_PASSWORD: must differ from JWT_ACCESS_SECRET');
    }
  }

  const logLevelRaw = source.LOG_LEVEL ?? 'info';
  if (!LOG_LEVELS.includes(logLevelRaw as LogLevel)) {
    errors.push(`LOG_LEVEL: expected one of ${LOG_LEVELS.join(', ')}`);
  }
  const logLevel = LOG_LEVELS.includes(logLevelRaw as LogLevel)
    ? (logLevelRaw as LogLevel)
    : 'info';

  const uniqueMissing = [...new Set(missing)];
  if (uniqueMissing.length > 0) {
    const message = `Отсутствуют обязательные переменные окружения: ${uniqueMissing.join(', ')}`;
    throw new EnvValidationError(uniqueMissing, message);
  }
  if (errors.length > 0) {
    throw new EnvValidationError(
      [...new Set(errors.map((error) => error.split(':')[0] ?? error))],
      `Некорректная конфигурация окружения: ${errors.join('; ')}`,
    );
  }

  return {
    nodeEnv,
    appOrigin,
    port,
    databaseUrl,
    jwtAccessSecret,
    jwtIssuer,
    jwtAudience,
    accessTtlSeconds,
    refreshTtlSeconds,
    cookieSecure,
    smtpHost,
    smtpPort,
    mailFrom,
    uploadDir,
    maxUploadBytes,
    demoSeed,
    demoPassword: demoSeed ? demoPasswordRaw : undefined,
    logLevel,
  };
}
