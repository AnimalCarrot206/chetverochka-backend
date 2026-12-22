import { Module } from '@nestjs/common';
import { AuditModule } from '../../infrastructure/audit/audit.module.js';
import { DeleteDocumentHandler, UploadDocumentHandler } from './documents.commands.js';
import { DocumentsController, RequestsDocumentsController } from './documents.controller.js';
import { DownloadDocumentHandler, ListDocumentsHandler } from './documents.queries.js';

@Module({
  imports: [AuditModule],
  controllers: [RequestsDocumentsController, DocumentsController],
  providers: [
    UploadDocumentHandler,
    DeleteDocumentHandler,
    ListDocumentsHandler,
    DownloadDocumentHandler,
  ],
})
export class DocumentsModule {}
