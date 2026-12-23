import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsNotFutureDate } from '../../../../shared/validators/date.validator.js';
import { IsFdiToothNumber } from '../../../../shared/validators/tooth.validator.js';
import { NoHtml } from '../../../../shared/validators/text-safety.validator.js';
import {
  EmptyToUndefined,
  NormalizeText,
} from '../../../../shared/validators/transforms.js';

/** Dentición permanente (32) + temporal (20). */
const MAX_TEETH = 52;

/** Los datos de una radiografía, siempre completos: al guardarla y al corregirla. */
export class XrayDetailsDto {
  @IsDateString()
  @IsNotFutureDate()
  takenDate!: string;

  /** Vacío = es de toda la boca. */
  @IsArray()
  @ArrayMaxSize(MAX_TEETH)
  @ArrayUnique()
  @IsInt({ each: true })
  @IsFdiToothNumber({ each: true })
  toothNumbers!: number[];

  /** Sin valor = sin nota (borra la que tenía). */
  @IsOptional()
  @EmptyToUndefined()
  @NormalizeText()
  @IsString()
  @MaxLength(500)
  @NoHtml()
  notes?: string;
}
