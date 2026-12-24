import { OmitType, PartialType } from '@nestjs/mapped-types';
import { IsOptional, MaxLength } from 'class-validator';
import {
  EmptyToUndefined,
  Trim,
} from '../../../../shared/validators/transforms.js';
import { IsE164Phone } from '../../../../shared/validators/phone.validator.js';
import { CreatePatientDto } from './create-patient.dto.js';

// El correo viene de CreatePatientDto (CLI-181), también opcional acá.
export class UpdatePatientDto extends PartialType(
  OmitType(CreatePatientDto, ['userId', 'phone'] as const),
) {
  /** null quita el teléfono de la ficha (era el de un familiar, por ejemplo). */
  @IsOptional()
  @EmptyToUndefined()
  @Trim()
  @IsE164Phone()
  @MaxLength(20)
  phone?: string | null;
}
