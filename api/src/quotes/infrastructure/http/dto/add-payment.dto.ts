import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaymentMethod } from '../../../domain/PaymentMethod.js';
import { ChargeLinesDto } from './charge-lines.dto.js';

/** Un pago en efectivo: qué tratamientos cubre y cuánto de cada uno. */
export class AddPaymentDto extends ChargeLinesDto {
  /**
   * Solo efectivo por esta vía (CLI-159): el QR BANECO se registra solo al
   * verificarlo contra el banco (POST /finances/qr-charges/:id/verify), nunca
   * a mano. Por defecto, efectivo.
   */
  @IsOptional()
  @IsIn([PaymentMethod.CASH])
  paymentMethod?: typeof PaymentMethod.CASH;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
