import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { InviteChannel } from '../../../../patient-invites/domain/PatientInvite.js';
import { toE164 } from '../../../../shared/phone.util.js';
import { IsNotFutureDate } from '../../../../shared/validators/date.validator.js';
import { IsPersonName } from '../../../../shared/validators/full-name.validator.js';
import { IsE164Phone } from '../../../../shared/validators/phone.validator.js';
import { NoHtml } from '../../../../shared/validators/text-safety.validator.js';
import { IsFdiToothNumber } from '../../../../shared/validators/tooth.validator.js';
import {
  NormalizeEmail,
  NormalizeName,
  NormalizeText,
} from '../../../../shared/validators/transforms.js';
import { MAX_TEETH } from './doctor-plan-args.dto.js';
import { DATE_REGEX } from './doctor-tool-args.dto.js';

/**
 * Argumentos de las herramientas de la historia clínica. Al confirmar, el
 * manejador llama al servicio del panel sin pasar por su controlador, así que
 * las reglas de forma de esos DTO (largos, sin HTML, teléfono E.164, pieza
 * FDI) se repiten aquí: lo que el panel rechazaría, esto también.
 */
const MAX_NAME = 80;
const MAX_NOTE = 500;
const MIN_NOTE = 3;
/** El catálogo tiene 12 antecedentes: nadie dicta más en un mensaje. */
const MAX_CONDITIONS = 12;
const MAX_MEDICATIONS = 20;
const MAX_FINDINGS = 20;

/** Qué parte de la historia clínica se pide. `contact` no viene si no se pide. */
export const CLINICAL_SECTIONS = [
  'medical_history',
  'diagnosis',
  'exam',
  'xrays',
  'contact',
] as const;
export type ClinicalSection = (typeof CLINICAL_SECTIONS)[number];

export const INVITE_CHANNELS = [
  InviteChannel.EMAIL,
  InviteChannel.WHATSAPP,
] as const;

/** Sí / No / No sabe: los tres valores que guarda la ficha. */
export const TRI_STATE = ['yes', 'no', 'unknown'] as const;
export type TriState = (typeof TRI_STATE)[number];

/**
 * Un teléfono dictado de cualquier forma («70012345», «+591 700-12345») pasa
 * a E.164; si no es un número válido queda como vino y lo rechaza IsE164Phone.
 */
function NormalizePhone(): PropertyDecorator {
  return Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? (toE164(value) ?? value.trim()) : value,
  );
}

export class PatientClinicalRecordArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @IsIn(CLINICAL_SECTIONS)
  section?: ClinicalSection;
}

/** Datos de contacto de la ficha. Nombre, documento y nacimiento no se cambian desde el chat. */
export class ProposePatientUpdateArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @NormalizePhone()
  @IsE164Phone()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @NormalizeEmail()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @IsOptional()
  @NormalizeName()
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  @NoHtml()
  address?: string;

  @IsOptional()
  @NormalizeName()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoHtml()
  zona?: string;

  @IsOptional()
  @NormalizeName()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  @NoHtml()
  ciudad?: string;

  @IsOptional()
  @IsString()
  @NormalizeName()
  @IsPersonName()
  @MinLength(3)
  @MaxLength(100)
  emergencyFirstName?: string;

  @IsOptional()
  @IsString()
  @NormalizeName()
  @IsPersonName()
  @MinLength(3)
  @MaxLength(100)
  emergencyLastName?: string;

  @IsOptional()
  @NormalizePhone()
  @IsE164Phone()
  @MaxLength(20)
  emergencyPhone?: string;

  @IsOptional()
  @NormalizeName()
  @IsString()
  @MinLength(3)
  @MaxLength(100)
  @NoHtml()
  emergencyRelationship?: string;
}

export class ProposePatientInviteArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsIn(INVITE_CHANNELS)
  channel!: InviteChannel;
}

/** Un antecedente a sumar, por su nombre: el código del catálogo lo pone el servidor. */
export class ConditionToAddDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  condition!: string;

  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(MIN_NOTE)
  @MaxLength(MAX_NOTE)
  @NoHtml()
  notes?: string;
}

export class MedicationToAddDto {
  @NormalizeName()
  @IsString()
  @MinLength(2)
  @MaxLength(150)
  @NoHtml()
  drug!: string;

  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(1)
  @MaxLength(50)
  @NoHtml()
  dose?: string;

  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @NoHtml()
  frequency?: string;
}

/**
 * Solo el cambio: lo que no se nombra queda como está. Reescribir o vaciar
 * «otras enfermedades» se hace en el panel; desde aquí solo se le suma.
 */
export class ProposeMedicalHistoryUpdateArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CONDITIONS)
  @ValidateNested({ each: true })
  @Type(() => ConditionToAddDto)
  addConditions?: ConditionToAddDto[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_CONDITIONS)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(MAX_NAME, { each: true })
  removeConditions?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MEDICATIONS)
  @ValidateNested({ each: true })
  @Type(() => MedicationToAddDto)
  addMedications?: MedicationToAddDto[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_MEDICATIONS)
  @IsString({ each: true })
  @MinLength(2, { each: true })
  @MaxLength(150, { each: true })
  removeMedications?: string[];

  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(MIN_NOTE)
  @MaxLength(MAX_NOTE)
  @NoHtml()
  addOtherDiseases?: string;

  @IsOptional()
  @IsIn(TRI_STATE)
  anesthesiaReactions?: TriState;

  /** Fecha de la última menstruación: de ahí sale el trimestre. */
  @IsOptional()
  @Matches(DATE_REGEX, {
    message: 'lastPeriodDate debe tener el formato YYYY-MM-DD',
  })
  @IsNotFutureDate()
  lastPeriodDate?: string;

  /** true = ya no está embarazada: se borra la fecha. */
  @IsOptional()
  @IsBoolean()
  notPregnant?: boolean;
}

/** Un hallazgo a sumar al diagnóstico, por el nombre del diagnóstico. */
export class FindingToAddDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  diagnosis!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TEETH)
  @ArrayUnique()
  @IsFdiToothNumber({ each: true })
  teeth?: number[];

  /** «clase II», «grado 2»: el servidor lo lleva al código. */
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  modifier?: string;

  /** Lo que el panel llama «Descripción» del hallazgo. */
  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(MIN_NOTE)
  @MaxLength(MAX_NOTE)
  @NoHtml()
  description?: string;

  @IsOptional()
  @IsBoolean()
  xray?: boolean;
}

export class FindingToRemoveDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  diagnosis!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_TEETH)
  @ArrayUnique()
  @IsFdiToothNumber({ each: true })
  teeth?: number[];
}

/**
 * Un cambio al diagnóstico vigente. El examen se guarda entero cada vez: el
 * servidor arma la versión nueva con lo que había más este cambio.
 */
export class ProposeDiagnosisUpdateArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(MAX_NAME)
  patient!: string;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FINDINGS)
  @ValidateNested({ each: true })
  @Type(() => FindingToAddDto)
  add?: FindingToAddDto[];

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_FINDINGS)
  @ValidateNested({ each: true })
  @Type(() => FindingToRemoveDto)
  remove?: FindingToRemoveDto[];

  @IsOptional()
  @NormalizeText()
  @IsString()
  @MinLength(MIN_NOTE)
  @MaxLength(MAX_NOTE)
  @NoHtml()
  reason?: string;
}
