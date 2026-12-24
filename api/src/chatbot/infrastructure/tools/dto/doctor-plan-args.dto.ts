import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { NoHtml } from '../../../../shared/validators/text-safety.validator.js';
import { DATE_REGEX } from './doctor-tool-args.dto.js';

export const QUOTE_CHANGES = ['add', 'remove', 'share'] as const;
export type QuoteChange = (typeof QUOTE_CHANGES)[number];

/** Las caras de una pieza como las dice el doctor; el código interno sale del servidor. */
export const SURFACE_NAMES = [
  'vestibular',
  'palatina',
  'lingual',
  'mesial',
  'distal',
  'oclusal',
  'incisal',
] as const;
export type SurfaceName = (typeof SURFACE_NAMES)[number];

const MAX_NAME = 80;
/** Boca completa permanente: el tope de piezas de una sola aplicación. */
export const MAX_TEETH = 32;
export const MAX_QUANTITY = 99;
/** Tope de cordura para un precio dictado: nada del catálogo se acerca. */
export const MAX_PRICE = 1_000_000;
export const MAX_NOTES = 500;

/**
 * Qué cobrar con QR. Por número de presupuesto y de línea, tal como los
 * muestra get_patient_treatments: el modelo nunca maneja ids ni decide un
 * monto (cada tratamiento se cobra por su saldo completo, lo calcula el
 * servidor). `askedAmount` solo se compara: si el doctor pidió un monto y no
 * es el que se cobraría, no hay tarjeta.
 */
export class ProposeQrChargeArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  quote?: number;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  @Min(1, { each: true })
  lines?: number[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_PRICE)
  askedAmount?: number;
}

/**
 * Un tratamiento que el doctor ya realizó. El tratamiento va por nombre y se
 * busca en el catálogo; las piezas, por su número. El servidor valida que
 * existan y que correspondan al tratamiento antes de mostrar la tarjeta.
 */
export class ProposeTreatmentRecordArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  treatment!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TEETH)
  @IsInt({ each: true })
  teeth?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @IsIn(SURFACE_NAMES, { each: true })
  surfaces?: SurfaceName[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_PRICE)
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity?: number;

  @IsOptional()
  @Matches(DATE_REGEX, { message: 'la fecha debe tener el formato YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(MAX_NOTES)
  @NoHtml()
  notes?: string;
}

/** Un cambio en el presupuesto abierto del paciente (el mismo que edita el panel). */
export class ProposeQuoteChangeArgsDto {
  @IsIn(QUOTE_CHANGES)
  action!: QuoteChange;

  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  treatment?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TEETH)
  @IsInt({ each: true })
  teeth?: number[];

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @IsPositive()
  @Max(MAX_PRICE)
  price?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_QUANTITY)
  quantity?: number;
}
