import { Module } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LoggerModule } from 'nestjs-pino';
import { ConfigModule } from './config/config.module.js';
import { APP_ENV, type AppEnv } from './config/env.js';
import { PrismaModule } from './infrastructure/prisma/prisma.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { AdminModule } from './modules/admin/admin.module.js';
import { ApprovalsModule } from './modules/approvals/approvals.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { DeliveriesModule } from './modules/deliveries/deliveries.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { EventsModule } from './modules/events/events.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { OffersModule } from './modules/offers/offers.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PaymentsModule } from './modules/payments/payments.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { RequestsModule } from './modules/requests/requests.module.js';
import { SchedulerModule } from './modules/schedule/scheduler.module.js';
import { SuppliersModule } from './modules/suppliers/suppliers.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule,
    LoggerModule.forRootAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => ({
        pinoHttp: {
          level: env.logLevel,
          genReqId: (req: IncomingMessage, res: ServerResponse) => {
            const header = req.headers['x-request-id'];
            const candidate = Array.isArray(header) ? header[0] : header;
            const id =
              typeof candidate === 'string' && /^[A-Za-z0-9._-]{1,64}$/.test(candidate)
                ? candidate
                : randomUUID();
            res.setHeader('X-Request-Id', id);
            return id;
          },
          redact: {
            paths: [
              'req.headers.authorization',
              'req.headers.cookie',
              'req.headers["x-csrf-guard"]',
              'res.headers["set-cookie"]',
            ],
            censor: '[REDACTED]',
          },
        },
      }),
    }),
    CqrsModule.forRoot(),
    PrismaModule,
    StorageModule,
    AuthModule,
    UsersModule,
    AdminModule,
    NotificationsModule,
    DashboardModule,
    EventsModule,
    CatalogModule,
    SuppliersModule,
    RequestsModule,
    OffersModule,
    ApprovalsModule,
    DeliveriesModule,
    OrdersModule,
    PaymentsModule,
    DocumentsModule,
    ReportsModule,
    SchedulerModule,
    HealthModule,
  ],
})
export class AppModule {}
