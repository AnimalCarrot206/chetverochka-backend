import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { MailerModule } from '../../infrastructure/mail/mailer.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AdminAdminsController } from './admin-admins.controller.js';
import { AdminAdminsService } from './admin-admins.service.js';
import { AdminAuditController } from './admin-audit.controller.js';
import { AdminAuditService } from './admin-audit.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';
import { AdminGuard } from './admin.guard.js';

@Module({
  imports: [AuthModule, AuditModule, MailerModule, NotificationsModule],
  controllers: [AdminUsersController, AdminAdminsController, AdminAuditController],
  providers: [AdminGuard, AdminUsersService, AdminAdminsService, AdminAuditService],
})
export class AdminModule {}
