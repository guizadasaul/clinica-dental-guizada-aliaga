import { IsEmail, IsOptional, MaxLength } from 'class-validator';
import {
  EmptyToUndefined,
  NormalizeEmail,
  Trim,
} from '../../../../shared/validators/transforms.js';
import { IsE164Phone } from '../../../../shared/validators/phone.validator.js';

/** "Mis datos" del paciente: solo su teléfono y su correo de contacto. */
export class UpdateMyContactDto {
  @IsOptional()
  @EmptyToUndefined()
  @Trim()
  @IsE164Phone()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @EmptyToUndefined()
  @NormalizeEmail()
  @IsEmail({}, { message: 'El correo electrónico no es válido.' })
  @MaxLength(255)
  email?: string;
}
