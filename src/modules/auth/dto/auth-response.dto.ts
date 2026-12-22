import { ApiProperty } from '@nestjs/swagger';

export class RegisterDataDto {
  @ApiProperty({ example: '10000000-0000-4000-8000-000000000011' })
  id!: string;

  @ApiProperty({ example: 'UNVERIFIED', enum: ['UNVERIFIED'] })
  status!: 'UNVERIFIED';
}

export class RegisterResponseDto {
  @ApiProperty({ type: () => RegisterDataDto })
  data!: RegisterDataDto;
}

export class VerifyDataDto {
  @ApiProperty({ example: 'ACTIVE', enum: ['ACTIVE', 'PENDING'] })
  status!: 'ACTIVE' | 'PENDING';
}

export class VerifyResponseDto {
  @ApiProperty({ type: () => VerifyDataDto })
  data!: VerifyDataDto;
}

export class OkDataDto {
  @ApiProperty({ example: true, enum: [true] })
  ok!: true;
}

export class ResendResponseDto {
  @ApiProperty({ type: () => OkDataDto })
  data!: OkDataDto;
}

export class OkResponseDto {
  @ApiProperty({ type: () => OkDataDto })
  data!: OkDataDto;
}

export class AuthSupplierDto {
  @ApiProperty({ example: '20000000-0000-4000-8000-000000000001' })
  id!: string;

  @ApiProperty({ example: 'Посуда и сервировка' })
  name!: string;

  @ApiProperty({ example: 'г. Тестовск, ул. Складская, д. 1' })
  pickupAddress!: string;

  @ApiProperty({ example: 1 })
  version!: number;
}

export class AuthUserDto {
  @ApiProperty({ example: '10000000-0000-4000-8000-000000000011' })
  id!: string;

  @ApiProperty({ example: 'organizer@example.com' })
  email!: string;

  @ApiProperty({ example: 'Анна Организатор' })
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

  @ApiProperty({ type: () => AuthSupplierDto, nullable: true })
  supplier!: AuthSupplierDto | null;
}

export class AuthDataDto {
  @ApiProperty({ example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' })
  accessToken!: string;

  @ApiProperty({ example: 900 })
  expiresIn!: number;

  @ApiProperty({ type: () => AuthUserDto })
  user!: AuthUserDto;
}

export class AuthResponseDto {
  @ApiProperty({ type: () => AuthDataDto })
  data!: AuthDataDto;
}
