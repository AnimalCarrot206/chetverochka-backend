import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { MailerModule } from '../../infrastructure/mail/mailer.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ActionTokenService } from './action-token.service.js';
import { AuthController } from './auth.controller.js';
import { AuthPasswordResetService } from './auth-password-reset.service.js';
import { AuthRegistrationService } from './auth-registration.service.js';
import { AuthSessionService } from './auth-session.service.js';
import { CsrfGuard } from './guards/csrf.guard.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { PasswordHasher } from './password-hasher.js';
import { SessionService } from './session.service.js';

/**
 * Ядро аутентификации: регистрация, подтверждение почты, вход, сессии,
 * глобальный JWT-guard и CSRF-проверка refresh/logout.
 */
@Module({
  imports: [
    MailerModule,
    AuditModule,
    NotificationsModule,
    JwtModule.registerAsync({
      inject: [APP_ENV],
      useFactory: (env: AppEnv) => ({
        secret: env.jwtAccessSecret,
        signOptions: {
          algorithm: 'HS256',
          expiresIn: env.accessTtlSeconds,
          issuer: env.jwtIssuer,
          audience: env.jwtAudience,
        },
        verifyOptions: {
          algorithms: ['HS256'],
          issuer: env.jwtIssuer,
          audience: env.jwtAudience,
        },
      }),
    }),
  ],
  controllers: [AuthController],
  providers: [
    PasswordHasher,
    ActionTokenService,
    SessionService,
    AuthRegistrationService,
    AuthPasswordResetService,
    AuthSessionService,
    CsrfGuard,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
  exports: [
    PasswordHasher,
    ActionTokenService,
    SessionService,
    AuthRegistrationService,
    AuthPasswordResetService,
    AuthSessionService,
    JwtModule,
  ],
})
export class AuthModule {}
