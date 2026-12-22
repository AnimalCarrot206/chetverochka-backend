import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { CreateOrdersHandler } from './orders.commands.js';
import { OrdersController } from './orders.controller.js';
import { GetOrderHandler, ListOrdersHandler } from './orders.queries.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [OrdersController],
  providers: [CreateOrdersHandler, ListOrdersHandler, GetOrderHandler],
})
export class OrdersModule {}
