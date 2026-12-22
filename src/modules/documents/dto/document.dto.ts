import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { DocumentKind } from '../../../generated/prisma/client.js';

export class DocumentDto {
  @ApiProperty({ example: '50000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: '10000000-0000-4000-8000-000000000001' })
  requestId!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  orderId!: string | null;

  @ApiProperty({ example: '10000000-0000-4000-8000-000000000002' })
  authorId!: string;

  @ApiProperty({ example: 'Договор поставки.pdf' })
  name!: string;

  @ApiProperty({ enum: DocumentKind, example: DocumentKind.CONTRACT })
  kind!: DocumentKind;

  @ApiProperty({ example: 'application/pdf' })
  mime!: string;

  @ApiProperty({ example: 102400 })
  size!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class DocumentResponseDto {
  @ApiProperty({ type: () => DocumentDto })
  data!: DocumentDto;
}

export class DocumentListResponseDto {
  @ApiProperty({ type: () => [DocumentDto] })
  data!: DocumentDto[];
}

export class ListDocumentsQueryDto {
  @ApiPropertyOptional({ format: 'uuid', description: 'Обязателен для поставщика' })
  @IsOptional()
  @IsUUID('4', { message: 'orderId должен быть UUID' })
  orderId?: string;

  @ApiPropertyOptional({ enum: DocumentKind })
  @IsOptional()
  @IsEnum(DocumentKind, { message: 'Недопустимый тип документа' })
  kind?: DocumentKind;
}

export class UploadDocumentDto {
  @ApiProperty({ enum: DocumentKind, example: DocumentKind.CONTRACT })
  @IsEnum(DocumentKind, { message: 'Недопустимый тип документа' })
  kind!: DocumentKind;

  @ApiPropertyOptional({ format: 'uuid', description: 'Обязателен для поставщика' })
  @IsOptional()
  @IsUUID('4', { message: 'orderId должен быть UUID' })
  orderId?: string;
}

export class UploadDocumentBodyDto {
  @ApiProperty({ type: 'string', format: 'binary' })
  file!: unknown;

  @ApiProperty({ enum: DocumentKind })
  kind!: DocumentKind;

  @ApiPropertyOptional({ format: 'uuid' })
  orderId?: string;
}
