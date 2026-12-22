import { Module } from '@nestjs/common';
import { ReportsController } from './reports.controller.js';
import { ExportReportsRequestsHandler, ListReportsRequestsHandler } from './reports.queries.js';

@Module({
  controllers: [ReportsController],
  providers: [ListReportsRequestsHandler, ExportReportsRequestsHandler],
})
export class ReportsModule {}
