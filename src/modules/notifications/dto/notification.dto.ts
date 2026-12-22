import { Transform, Type, type TransformFnParams } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

function parseBoolean({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  if (raw === 'true' || raw === true) {
    return true;
  }
  if (raw === 'false' || raw === false) {
    return false;
  }
  return raw;
}

export class NotificationsQueryDto {
  @ApiPropertyOptional({
    example: true,
    description: 'true — только непрочитанные, false — только прочитанные',
  })
  @IsOptional()
  @Transform(parseBoolean)
  @IsBoolean({ message: 'unread должен быть true или false' })
  unread?: boolean;

  @ApiPropertyOptional({ example: 1, minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'page должен быть целым числом' })
  @Min(1, { message: 'page должен быть не меньше 1' })
  page?: number;

  @ApiPropertyOptional({ example: 20, minimum: 1, maximum: 100, default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'pageSize должен быть целым числом' })
  @Min(1, { message: 'pageSize должен быть не меньше 1' })
  @Max(100, { message: 'pageSize должен быть не больше 100' })
  pageSize?: number;
}

export class NotificationDto {
  @ApiProperty({ example: '40000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'user.verified' })
  type!: string;

  @ApiProperty({ example: 'Пользователь подтвердил почту и ожидает одобрения.' })
  text!: string;

  @ApiProperty({ type: String, nullable: true, example: '/admin/users' })
  path!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;
}

export class NotificationMetaDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  pageSize!: number;

  @ApiProperty({ example: 3 })
  total!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;

  @ApiProperty({ example: 1 })
  unreadCount!: number;
}

export class NotificationListResponseDto {
  @ApiProperty({ type: () => [NotificationDto] })
  data!: NotificationDto[];

  @ApiProperty({ type: () => NotificationMetaDto })
  meta!: NotificationMetaDto;
}

export class NotificationResponseDto {
  @ApiProperty({ type: () => NotificationDto })
  data!: NotificationDto;
}

export class ReadAllNotificationsDataDto {
  @ApiProperty({ example: 2, description: 'Количество отмеченных уведомлений' })
  count!: number;
}

export class ReadAllNotificationsResponseDto {
  @ApiProperty({ type: () => ReadAllNotificationsDataDto })
  data!: ReadAllNotificationsDataDto;
}
