import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  ApproveRequestHandler,
  RejectRequestHandler,
  ReopenRequestHandler,
} from './approvals.commands.js';
import { ApprovalsController } from './approvals.controller.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [ApprovalsController],
  providers: [ApproveRequestHandler, RejectRequestHandler, ReopenRequestHandler],
})
export class ApprovalsModule {}
