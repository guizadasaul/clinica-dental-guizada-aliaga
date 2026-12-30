import {
  IntersectionType,
  OmitType,
  PartialType,
  PickType,
} from '@nestjs/mapped-types';
import { IsOptional, MaxLength } from 'class-validator';
import {
  EmptyToUndefined,
  Trim,
} from '../../../../shared/validators/transforms.js';
import { IsE164Phone } from '../../../../shared/validators/phone.validator.js';
import { CreatePatientDto } from './create-patient.dto.js';

// El correo viene de CreatePatientDto (CLI-181), también opcional acá. El
// documento va aparte: PartialType lo haría opcional campo por campo, y tipo y
// número van siempre juntos.
export class UpdatePatientDto extends IntersectionType(
  PartialType(
    OmitType(CreatePatientDto, [
      'userId',
      'phone',
      'documentType',
      'dni',
    ] as const),
  ),
  PickType(CreatePatientDto, ['documentType', 'dni'] as const),
) {
  /** null quita el teléfono de la ficha (era el de un familiar, por ejemplo). */
  @IsOptional()
  @EmptyToUndefined()
  @Trim()
  @IsE164Phone()
  @MaxLength(20)
  phone?: string | null;
}
