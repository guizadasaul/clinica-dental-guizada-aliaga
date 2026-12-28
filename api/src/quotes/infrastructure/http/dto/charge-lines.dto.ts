import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsNumber,
  IsOptional,
  IsPositive,
  IsUUID,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { NotTogetherWith } from '../../../../shared/validators/not-together-with.validator.js';
import type { LineToCharge } from '../../../application/charged-lines.js';

const MAX_LINES = 100;
const CHOOSE_ONE = { message: 'Elige al menos un tratamiento' };

/** Cuánto se cobra de un tratamiento: el saldo completo o una parte. */
export class ChargeLineDto {
  /** Clave de la línea del presupuesto. */
  @IsUUID('all')
  key!: string;

  @IsNumber(
    { maxDecimalPlaces: 2 },
    { message: 'El monto lleva como máximo dos decimales' },
  )
  @IsPositive({ message: 'El monto tiene que ser mayor a 0' })
  amount!: number;
}

/**
 * Los tratamientos que cobra el doctor, en efectivo o con QR. Viene `lines`
 * (un monto por tratamiento) o `lineKeys` (cada uno por su saldo completo:
 * CLI-261, lo que manda una app que quedó abierta de antes), nunca los dos.
 */
export abstract class ChargeLinesDto {
  @IsOptional()
  @NotTogetherWith('lineKeys')
  @IsArray()
  @ArrayNotEmpty(CHOOSE_ONE)
  @ArrayMaxSize(MAX_LINES)
  @ArrayUnique((line: ChargeLineDto | null) => line?.key, {
    message: 'Un tratamiento no puede venir dos veces',
  })
  @ValidateNested({ each: true })
  @Type(() => ChargeLineDto)
  lines?: ChargeLineDto[];

  @ValidateIf((dto: ChargeLinesDto) => !dto.lines)
  @IsArray()
  @ArrayNotEmpty(CHOOSE_ONE)
  @ArrayMaxSize(MAX_LINES)
  @IsUUID('all', { each: true })
  lineKeys?: string[];
}

export function linesToCharge(dto: ChargeLinesDto): LineToCharge[] {
  return dto.lines ?? dto.lineKeys ?? [];
}
