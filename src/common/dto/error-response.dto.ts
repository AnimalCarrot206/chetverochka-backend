import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ErrorBodyDto {
  @ApiProperty({ example: 'NOT_FOUND', description: 'Код ошибки' })
  code!: string;

  @ApiProperty({ example: 'Ресурс не найден', description: 'Сообщение для пользователя' })
  message!: string;

  @ApiPropertyOptional({
    example: { fields: [{ field: 'email', reason: 'Некорректный адрес' }] },
    description: 'Дополнительные сведения об ошибке',
    type: 'object',
    additionalProperties: true,
  })
  details?: Record<string, unknown>;

  @ApiProperty({ example: 'demo-001', description: 'Идентификатор запроса для диагностики' })
  traceId!: string;
}

export class ErrorResponseDto {
  @ApiProperty({ type: ErrorBodyDto })
  error!: ErrorBodyDto;
}
