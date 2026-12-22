import { Controller, Get, Query, Req, Res } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  ExportReportsRequestsQuery,
  ListReportsRequestsQuery,
  type ReportExportResult,
  type ReportsResult,
} from './reports.queries.js';
import {
  ReportsExportQueryDto,
  ReportsRequestsQueryDto,
  ReportsRequestsResponseDto,
} from './dto/report.dto.js';

@ApiTags('reports')
@ApiBearerAuth('bearer')
@Controller('reports')
export class ReportsController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('requests/export')
  @ApiProduces('text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  @ApiOperation({
    operationId: 'reportsRequestsExport',
    summary: 'Экспорт отчёта по заявкам в CSV (UTF-8 BOM) или XLSX',
  })
  @ApiOkResponse({ description: 'Файл отчёта' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  async export(
    @Query() query: ReportsExportQueryDto,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    const result = await this.queryBus.execute<ExportReportsRequestsQuery, ReportExportResult>(
      new ExportReportsRequestsQuery(actor.id, actor.role, query),
    );
    response.setHeader('Content-Type', result.contentType);
    response.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Length', String(result.buffer.length));
    response.send(result.buffer);
  }

  @Get('requests')
  @ApiOperation({ operationId: 'reportsRequestsList', summary: 'Отчёт по заявкам с итогами' })
  @ApiOkResponse({ type: ReportsRequestsResponseDto, description: 'Строки отчёта, meta и totals' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  list(
    @Query() query: ReportsRequestsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<ReportsResult> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER']);
    return this.queryBus.execute<ListReportsRequestsQuery, ReportsResult>(
      new ListReportsRequestsQuery(actor.id, actor.role, query),
    );
  }
}
