import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../auth/password-hasher.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export class UpdateProfileDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия профиля' })
  @IsInt({ message: 'Версия должна быть целым числом' })
  version!: number;

  @ApiPropertyOptional({ example: 'Иван Иванов', maxLength: 255 })
  @ValidateIf((_object: unknown, value: unknown) => value !== undefined)
  @Transform(trimString)
  @IsString({ message: 'Имя должно быть строкой' })
  @IsNotEmpty({ message: 'Имя не может быть пустым' })
  @MaxLength(255)
  fullName?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+7 900 000-00-00',
    maxLength: 32,
  })
  @IsOptional()
  @Transform(trimString)
  @IsString({ message: 'Телефон должен быть строкой' })
  @MaxLength(32)
  phone?: string | null;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'Correct-Horse-Battery-1', maxLength: 1024 })
  @IsString({ message: 'Текущий пароль должен быть строкой' })
  @IsNotEmpty({ message: 'Укажите текущий пароль' })
  @MaxLength(1024)
  currentPassword!: string;

  @ApiProperty({
    example: 'New-Correct-Horse-Battery-2',
    minLength: PASSWORD_MIN_LENGTH,
    maxLength: PASSWORD_MAX_LENGTH,
  })
  @IsString({ message: 'Новый пароль должен быть строкой' })
  @MinLength(PASSWORD_MIN_LENGTH, {
    message: `Новый пароль не может быть короче ${PASSWORD_MIN_LENGTH} символов`,
  })
  @MaxLength(PASSWORD_MAX_LENGTH, {
    message: `Новый пароль не может быть длиннее ${PASSWORD_MAX_LENGTH} символов`,
  })
  newPassword!: string;
}

export class UserSupplierDto {
  @ApiProperty({ example: '20000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'ООО «Поставщик»' })
  name!: string;

  @ApiProperty({ example: 'г. Москва, ул. Складская, д. 1' })
  pickupAddress!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class UserDto {
  @ApiProperty({ example: '10000000-0000-4000-8000-000000000011' })
  id!: string;

  @ApiProperty({ example: 'organizer@example.com' })
  email!: string;

  @ApiProperty({ example: 'Иван Иванов' })
  fullName!: string;

  @ApiProperty({ type: String, nullable: true, example: '+7 900 000-00-00' })
  phone!: string | null;

  @ApiProperty({
    example: 'ORGANIZER',
    enum: ['ORGANIZER', 'PURCHASER', 'SUPPLIER', 'COURIER', 'ADMIN'],
  })
  role!: string;

  @ApiProperty({
    example: 'ACTIVE',
    enum: ['UNVERIFIED', 'PENDING', 'ACTIVE', 'REJECTED', 'BLOCKED'],
  })
  status!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  verifiedAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: () => UserSupplierDto, nullable: true })
  supplier!: UserSupplierDto | null;
}

export class UserResponseDto {
  @ApiProperty({ type: () => UserDto })
  data!: UserDto;
}

export class PasswordChangedDataDto {
  @ApiProperty({ example: true, enum: [true] })
  ok!: true;
}

export class PasswordChangedResponseDto {
  @ApiProperty({ type: () => PasswordChangedDataDto })
  data!: PasswordChangedDataDto;
}
