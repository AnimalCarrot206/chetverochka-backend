import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  CreateInvitationsHandler,
  DeclineInvitationHandler,
  RespondInvitationHandler,
} from './offers.commands.js';
import { OffersController } from './offers.controller.js';
import {
  GetSupplierInvitationHandler,
  ListRequestInvitationsHandler,
  ListSupplierInvitationsHandler,
} from './offers.queries.js';
import { SubmitReviewHandler } from './offers.review.commands.js';
import {
  CalculateEstimateHandler,
  GetComparisonHandler,
  GetRevisionHandler,
  ListRevisionsHandler,
} from './offers.review.queries.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [OffersController],
  providers: [
    CreateInvitationsHandler,
    RespondInvitationHandler,
    DeclineInvitationHandler,
    ListRequestInvitationsHandler,
    ListSupplierInvitationsHandler,
    GetSupplierInvitationHandler,
    GetComparisonHandler,
    CalculateEstimateHandler,
    SubmitReviewHandler,
    ListRevisionsHandler,
    GetRevisionHandler,
  ],
})
export class OffersModule {}
