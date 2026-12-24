import { IsInt, Max, Min } from 'class-validator';
import { MAX_RECEIPT_NUMBER } from '../../../domain/receipt-number.js';

const RANGE_MESSAGE = `El número tiene que estar entre 1 y ${MAX_RECEIPT_NUMBER}.`;

export class SetNextReceiptNumberDto {
  @IsInt({ message: 'El número tiene que ser entero.' })
  @Min(1, { message: RANGE_MESSAGE })
  @Max(MAX_RECEIPT_NUMBER, { message: RANGE_MESSAGE })
  nextNumber: number;
}
