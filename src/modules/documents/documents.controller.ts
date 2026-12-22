import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { createReadStream } from 'node:fs';
import { memoryStorage } from 'multer';
import { requireActor } from '../../common/access.js';
import { ErrorResponseDto } from '../../common/dto/error-response.dto.js';
import { resolveTraceId } from '../../common/filters/all-exceptions.filter.js';
import type { AuthenticatedRequest } from '../auth/authenticated-request.js';
import {
  DeleteDocumentCommand,
  UploadDocumentCommand,
  type UploadedDocumentFile,
} from './documents.commands.js';
import {
  DownloadDocumentQuery,
  ListDocumentsQuery,
  type DownloadDocumentResult,
} from './documents.queries.js';
import type { DocumentView } from './documents.views.js';
import { DOCUMENT_MAX_BYTES } from './documents.validation.js';
import {
  DocumentListResponseDto,
  DocumentResponseDto,
  ListDocumentsQueryDto,
  UploadDocumentBodyDto,
  UploadDocumentDto,
} from './dto/document.dto.js';

function requestTraceId(request: AuthenticatedRequest): string {
  return request.requestId ?? resolveTraceId(request);
}

@ApiTags('documents')
@ApiBearerAuth('bearer')
@Controller('requests')
export class RequestsDocumentsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':rid/documents')
  @ApiOperation({ operationId: 'requestDocumentsList', summary: 'Документы заявки' })
  @ApiOkResponse({ type: DocumentListResponseDto, description: 'Список документов' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка или заказ не найдены' })
  list(
    @Param('rid') rid: string,
    @Query() query: ListDocumentsQueryDto,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: DocumentView[] }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER']);
    return this.queryBus.execute<ListDocumentsQuery, { data: DocumentView[] }>(
      new ListDocumentsQuery(actor.id, actor.role, rid, query),
    );
  }

  @Post(':rid/documents')
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      defParamCharset: 'utf8',
      limits: { fileSize: DOCUMENT_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: UploadDocumentBodyDto })
  @ApiOperation({ operationId: 'requestDocumentsUpload', summary: 'Загрузить документ' })
  @ApiCreatedResponse({ type: DocumentResponseDto, description: 'Документ загружен' })
  @ApiBadRequestResponse({ type: ErrorResponseDto, description: 'Ошибка валидации' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Заявка или заказ не найдены' })
  @ApiUnsupportedMediaTypeResponse({
    type: ErrorResponseDto,
    description: 'Тип файла не поддерживается',
  })
  upload(
    @Param('rid') rid: string,
    @Body() dto: UploadDocumentDto,
    @UploadedFile() file: UploadedDocumentFile | undefined,
    @Req() request: AuthenticatedRequest,
  ): Promise<{ data: DocumentView }> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER']);
    return this.commandBus
      .execute<UploadDocumentCommand, DocumentView>(
        new UploadDocumentCommand(actor.id, actor.role, requestTraceId(request), rid, dto, file),
      )
      .then((data) => ({ data }));
  }
}

@ApiTags('documents')
@ApiBearerAuth('bearer')
@Controller('documents')
export class DocumentsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get(':id/download')
  @ApiProduces('application/octet-stream')
  @ApiOperation({
    operationId: 'documentsDownload',
    summary: 'Скачать документ (Content-Disposition: attachment)',
  })
  @ApiOkResponse({ description: 'Поток файла' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Доступ запрещён' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Документ не найден' })
  async download(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER']);
    const result = await this.queryBus.execute<DownloadDocumentQuery, DownloadDocumentResult>(
      new DownloadDocumentQuery(actor.id, actor.role, id),
    );
    const { document, filePath } = result;
    const encodedName = encodeURIComponent(document.name);
    response.setHeader('Content-Type', document.mime);
    response.setHeader(
      'Content-Disposition',
      `attachment; filename="document"; filename*=UTF-8''${encodedName}`,
    );
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Content-Length', String(document.size));
    const stream = createReadStream(filePath);
    stream.on('error', () => {
      if (!response.headersSent) {
        response.status(404).end();
      } else {
        response.destroy();
      }
    });
    stream.pipe(response);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'documentsDelete',
    summary: 'Удалить документ (только автор до архива)',
  })
  @ApiNoContentResponse({ description: 'Документ удалён' })
  @ApiUnauthorizedResponse({ type: ErrorResponseDto, description: 'Требуется вход' })
  @ApiForbiddenResponse({ type: ErrorResponseDto, description: 'Удалять может только автор' })
  @ApiNotFoundResponse({ type: ErrorResponseDto, description: 'Документ не найден' })
  async remove(@Param('id') id: string, @Req() request: AuthenticatedRequest): Promise<void> {
    const actor = requireActor(request, ['ORGANIZER', 'PURCHASER', 'SUPPLIER']);
    await this.commandBus.execute<DeleteDocumentCommand, undefined>(
      new DeleteDocumentCommand(actor.id, actor.role, requestTraceId(request), id),
    );
  }
}
