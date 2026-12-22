import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  AddItemHandler,
  ArchiveRequestHandler,
  CancelRequestHandler,
  ClaimRequestHandler,
  CreateCommentHandler,
  CreateRequestHandler,
  DeleteItemHandler,
  DeleteRequestHandler,
  ImportItemsHandler,
  NextRoundHandler,
  SubmitRequestHandler,
  UpdateItemHandler,
  UpdateRequestHandler,
} from './requests.commands.js';
import { RequestsController } from './requests.controller.js';
import {
  GetRequestHandler,
  ListCommentsHandler,
  ListFreeRequestsHandler,
  ListHistoryHandler,
  ListRequestsHandler,
} from './requests.queries.js';

@Module({
  imports: [AuditModule, NotificationsModule],
  controllers: [RequestsController],
  providers: [
    CreateRequestHandler,
    UpdateRequestHandler,
    DeleteRequestHandler,
    AddItemHandler,
    UpdateItemHandler,
    DeleteItemHandler,
    ImportItemsHandler,
    SubmitRequestHandler,
    ClaimRequestHandler,
    NextRoundHandler,
    CancelRequestHandler,
    ArchiveRequestHandler,
    CreateCommentHandler,
    ListRequestsHandler,
    ListFreeRequestsHandler,
    GetRequestHandler,
    ListCommentsHandler,
    ListHistoryHandler,
  ],
})
export class RequestsModule {}
