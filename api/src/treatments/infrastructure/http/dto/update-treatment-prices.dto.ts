import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsNumber,
  IsPositive,
  IsUUID,
  Max,
  ValidateNested,
} from 'class-validator';
import { MAX_BASE_PRICE } from '../../../domain/TreatmentPrice.js';

const MAX_CHANGES = 200;

export class TreatmentPriceChangeDto {
  @IsUUID()
  treatmentId!: string;

  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'El precio admite hasta dos decimales.' },
  )
  @IsPositive({ message: 'El precio tiene que ser mayor que 0.' })
  @Max(MAX_BASE_PRICE, {
    message: `El precio no puede pasar de ${MAX_BASE_PRICE}.`,
  })
  basePrice!: number;
}

export class UpdateTreatmentPricesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CHANGES)
  @ArrayUnique((change: TreatmentPriceChangeDto) => change?.treatmentId, {
    message: 'Cada tratamiento va una sola vez.',
  })
  @ValidateNested({ each: true })
  @Type(() => TreatmentPriceChangeDto)
  changes!: TreatmentPriceChangeDto[];
}
