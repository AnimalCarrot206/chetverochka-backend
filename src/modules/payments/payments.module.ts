import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PayOrderHandler } from './payments.commands.js';
import { PaymentsController } from './payments.controller.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [PaymentsController],
  providers: [PayOrderHandler],
})
export class PaymentsModule {}
