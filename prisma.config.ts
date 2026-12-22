import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const DATABASE_HOST = 'postgres';
const DATABASE_PORT = '5432';

function buildDatabaseUrlFromParts(): string | null {
  const user = process.env.POSTGRES_USER?.trim();
  const password = process.env.POSTGRES_PASSWORD;
  const database = process.env.POSTGRES_DB?.trim();
  if (!user || !password || !database) {
    return null;
  }
  return `postgresql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${DATABASE_HOST}:${DATABASE_PORT}/${encodeURIComponent(database)}?schema=public`;
}

function resolveDatabaseUrl(): string {
  const fromEnv = process.env.DATABASE_URL?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  if (process.argv.includes('generate')) {
    return 'postgresql://generate:generate@localhost:5432/generate';
  }
  const fromParts = buildDatabaseUrlFromParts();
  if (fromParts) {
    return fromParts;
  }
  throw new Error('Missing required environment variable: DATABASE_URL');
}

const databaseUrl = resolveDatabaseUrl();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    url: databaseUrl,
  },
});
