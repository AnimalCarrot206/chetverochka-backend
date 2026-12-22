import { Transform, type TransformFnParams } from 'class-transformer';
import {
  IsEmail,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RegistrationRole } from '../registration-role.js';

function trimString({ value }: TransformFnParams): unknown {
  const raw: unknown = value;
  return typeof raw === 'string' ? raw.trim() : raw;
}

export class RegisterDto {
  @ApiProperty({ example: 'organizer@example.com', maxLength: 254 })
  @Transform(trimString)
  @IsEmail({}, { message: 'Некорректный адрес электронной почты' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Correct-Horse-Battery-1', minLength: 12, maxLength: 128 })
  @IsString()
  @MinLength(12, { message: 'Пароль должен содержать не менее 12 символов' })
  @MaxLength(128, { message: 'Пароль должен содержать не более 128 символов' })
  password!: string;

  @ApiProperty({ example: 'Анна Организатор', maxLength: 255 })
  @Transform(trimString)
  @IsString()
  @IsNotEmpty({ message: 'Укажите имя' })
  @MaxLength(255)
  fullName!: string;

  @ApiPropertyOptional({ example: '+7 900 000-00-00', maxLength: 32 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(32)
  phone?: string;

  @ApiProperty({ enum: RegistrationRole, example: RegistrationRole.ORGANIZER })
  @IsEnum(RegistrationRole, { message: 'Недопустимая роль' })
  role!: RegistrationRole;

  @ApiPropertyOptional({ example: 'Посуда и сервировка', maxLength: 255 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(255)
  supplierName?: string;

  @ApiPropertyOptional({ example: 'г. Тестовск, ул. Складская, д. 1', maxLength: 500 })
  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(500)
  pickupAddress?: string;
}

export class VerifyDto {
  @ApiProperty({ example: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v', maxLength: 1024 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  token!: string;
}

export class ResendDto {
  @ApiProperty({ example: 'organizer@example.com', maxLength: 254 })
  @Transform(trimString)
  @IsEmail({}, { message: 'Некорректный адрес электронной почты' })
  @MaxLength(254)
  email!: string;
}

export class LoginDto {
  @ApiProperty({ example: 'organizer@example.com', maxLength: 254 })
  @Transform(trimString)
  @IsEmail({}, { message: 'Некорректный адрес электронной почты' })
  @MaxLength(254)
  email!: string;

  @ApiProperty({ example: 'Correct-Horse-Battery-1', maxLength: 1024 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  password!: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'organizer@example.com', maxLength: 254 })
  @Transform(trimString)
  @IsEmail({}, { message: 'Некорректный адрес электронной почты' })
  @MaxLength(254)
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({ example: 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v', maxLength: 1024 })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1024)
  token!: string;

  @ApiProperty({ example: 'Correct-Horse-Battery-1', minLength: 12, maxLength: 128 })
  @IsString()
  @MinLength(12, { message: 'Пароль должен содержать не менее 12 символов' })
  @MaxLength(128, { message: 'Пароль должен содержать не более 128 символов' })
  newPassword!: string;
}
