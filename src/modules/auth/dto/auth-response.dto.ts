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
