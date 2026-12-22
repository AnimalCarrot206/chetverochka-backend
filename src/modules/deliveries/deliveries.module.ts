import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  ClaimOrderHandler,
  PackOrderHandler,
  PickupParcelHandler,
  ReadyOrderHandler,
  ReleaseOrderHandler,
} from './deliveries.commands.js';
import { DeliveriesController } from './deliveries.controller.js';
import {
  FreeOrdersHandler,
  GetDeliveryRouteHandler,
  GetOrderParcelsHandler,
  GetParcelHandler,
} from './deliveries.queries.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [DeliveriesController],
  providers: [
    PackOrderHandler,
    ReadyOrderHandler,
    ClaimOrderHandler,
    ReleaseOrderHandler,
    PickupParcelHandler,
    FreeOrdersHandler,
    GetOrderParcelsHandler,
    GetParcelHandler,
    GetDeliveryRouteHandler,
  ],
})
export class DeliveriesModule {}
