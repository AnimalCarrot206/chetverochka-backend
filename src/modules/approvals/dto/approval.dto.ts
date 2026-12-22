import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MONEY_INPUT_PATTERN } from '../../../common/validation.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export class ApproveRequestDto {
  @ApiProperty({ example: 7, description: 'Актуальная версия заявки' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ example: 1, description: 'Номер утверждаемой версии сметы' })
  @IsInt({ message: 'revisionNo должен быть целым числом' })
  @Min(1, { message: 'revisionNo должен быть не меньше 1' })
  revisionNo!: number;

  @ApiProperty({ example: 2, description: 'Актуальная версия мероприятия' })
  @IsInt({ message: 'eventVersion должна быть целым числом' })
  @Min(1, { message: 'eventVersion должна быть не меньше 1' })
  eventVersion!: number;

  @ApiPropertyOptional({
    example: true,
    description: 'Подтверждение увеличения бюджета мероприятия и/или лимита заявки',
  })
  @IsOptional()
  @IsBoolean({ message: 'confirmIncrease должен быть true или false' })
  confirmIncrease?: boolean;

  @ApiPropertyOptional({
    type: String,
    example: '1500.00',
    description: 'Новый бюджет мероприятия при подтверждённом увеличении',
  })
  @IsOptional()
  @IsString({ message: 'newEventBudget должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'newEventBudget должен быть числом с не более чем двумя знаками после запятой',
  })
  newEventBudget?: string;

  @ApiPropertyOptional({
    type: String,
    example: '1200.00',
    description: 'Новый лимит заявки при подтверждённом увеличении',
  })
  @IsOptional()
  @IsString({ message: 'newBudgetLimit должен быть строкой' })
  @Matches(MONEY_INPUT_PATTERN, {
    message: 'newBudgetLimit должен быть числом с не более чем двумя знаками после запятой',
  })
  newBudgetLimit?: string;
}

export class RejectRequestDto {
  @ApiProperty({ example: 7 })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ example: 1 })
  @IsInt({ message: 'revisionNo должен быть целым числом' })
  @Min(1, { message: 'revisionNo должен быть не меньше 1' })
  revisionNo!: number;

  @ApiProperty({ example: 'Завышена цена на посуду', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @IsNotEmpty({ message: 'Укажите причину отклонения' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason!: string;
}

export class ReopenRequestDto {
  @ApiProperty({ example: 8 })
  @IsInt({ message: 'Версия должна быть целым числом' })
  @Min(1, { message: 'Версия должна быть не меньше 1' })
  version!: number;

  @ApiProperty({ example: 'Появились более выгодные предложения', maxLength: 1000 })
  @Transform(trimString)
  @IsString({ message: 'Причина должна быть строкой' })
  @IsNotEmpty({ message: 'Укажите причину возврата на доработку' })
  @MaxLength(1000, { message: 'Причина не может быть длиннее 1000 символов' })
  reason!: string;
}
