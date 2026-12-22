import { Module } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { APP_ENV, type AppEnv } from '../../config/env.js';
import { MAIL_TRANSPORT, MailerService, type MailTransport } from './mailer.service.js';

@Module({
  providers: [
    {
      provide: MAIL_TRANSPORT,
      inject: [APP_ENV],
      useFactory: (env: AppEnv): MailTransport =>
        nodemailer.createTransport({
          host: env.smtpHost,
          port: env.smtpPort,
          secure: false,
          ignoreTLS: true,
          requireTLS: false,
          connectionTimeout: 5000,
          greetingTimeout: 5000,
          socketTimeout: 10_000,
        }),
    },
    MailerService,
  ],
  exports: [MailerService],
})
export class MailerModule {}
