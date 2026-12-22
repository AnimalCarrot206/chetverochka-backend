import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { MailerModule } from '../../infrastructure/mail/mailer.module.js';
import { ActionTokenService } from './action-token.service.js';
import { PasswordHasher } from './password-hasher.js';
import { SessionService } from './session.service.js';

import { AuthRegistrationService } from './auth-registration.service.js';
import { AuthController } from './auth.controller.js';

/**
 * Ядро аутентификации: контроллер публичной регистрации/подтверждения и сервисы
 * для следующих задач этапа 05 (вход, сессии, администраторы).
 */
@Module({
  imports: [MailerModule, AuditModule],
  controllers: [AuthController],
  providers: [PasswordHasher, ActionTokenService, SessionService, AuthRegistrationService],
  exports: [
    PasswordHasher,
    ActionTokenService,
    SessionService,
    AuthRegistrationService,
  ],
})
export class AuthModule {}
