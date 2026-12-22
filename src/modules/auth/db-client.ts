import type { Prisma } from '../../generated/prisma/client.js';

/**
 * Клиент БД для операций, которым всё равно, выполняются они внутри интерактивной
 * транзакции (`tx`) или через корневой `PrismaService`.
 */
export type DbClient = Prisma.TransactionClient;
