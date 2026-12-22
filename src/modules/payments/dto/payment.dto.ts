import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Min } from 'class-validator';
import { OrderStatus } from '../../../generated/prisma/client.js';

export class PayOrderDto {
  @ApiProperty({ example: 1, description: 'Актуальная версия заказа' })
  @IsInt({ message: 'version должен быть целым числом' })
  @Min(1, { message: 'version должен быть не меньше 1' })
  version!: number;
}

export class PaymentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ example: '636.50' })
  amount!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  paidAt!: Date;

  @ApiProperty({ enum: ['SIMULATED'], example: 'SIMULATED' })
  mode!: 'SIMULATED';
}

export class PayOrderResultDto {
  @ApiProperty({ type: () => PaymentDto })
  payment!: PaymentDto;

  @ApiProperty({ enum: OrderStatus, example: OrderStatus.PAID })
  orderStatus!: OrderStatus;
}

export class PayOrderResponseDto {
  @ApiProperty({ type: () => PayOrderResultDto })
  data!: PayOrderResultDto;
}
