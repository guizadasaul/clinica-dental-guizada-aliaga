import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { CONTACT_INTENTS } from '../../../application/patient-texts.js';
import type { ContactIntent } from '../../../application/patient-texts.js';
import { DATE_REGEX, TIME_REGEX } from './doctor-tool-args.dto.js';

/** Ningún DTO del paciente acepta patientId/userId: la identidad sale del actor. */
export class MyAppointmentsArgsDto {
  @IsIn(['upcoming', 'past'])
  scope!: 'upcoming' | 'past';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}

export class MyTreatmentsArgsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

export class MyVisitsArgsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  limit?: number;
}

/**
 * Qué pagar con QR (CLI-236). Por número de presupuesto y de línea, tal como
 * los muestra get_my_quotes: el LLM nunca maneja ids. Sin líneas: el saldo
 * pendiente del presupuesto.
 */
export class CreateMyQrPaymentArgsDto {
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
}

/**
 * Para escribirle a su doctor. El doctor no se elige aquí: sale de sus citas
 * o de su ficha, en el servidor.
 */
export class ContactMyDoctorArgsDto {
  @IsIn(CONTACT_INTENTS)
  intent!: ContactIntent;

  @IsOptional()
  @Matches(DATE_REGEX, { message: 'date debe tener el formato YYYY-MM-DD' })
  date?: string;

  @IsOptional()
  @Matches(TIME_REGEX, { message: 'time debe tener el formato HH:mm' })
  time?: string;
}

/** Las partes de su historia clínica inicial, las mismas de "Mis datos". */
export const MY_CLINICAL_SECTIONS = [
  'medical_history',
  'hygiene',
  'exam',
  'diagnosis',
] as const;
export type MyClinicalSection = (typeof MY_CLINICAL_SECTIONS)[number];

export class MyClinicalRecordArgsDto {
  @IsOptional()
  @IsIn(MY_CLINICAL_SECTIONS)
  section?: MyClinicalSection;
}

/** Las pantallas del panel del paciente a las que el asistente da un botón. */
export const MY_PANEL_SCREENS = [
  'appointments',
  'treatments',
  'payments',
  'profile',
  'guide',
] as const;
export type MyPanelScreen = (typeof MY_PANEL_SCREENS)[number];

export class MyPanelLinkArgsDto {
  @IsIn(MY_PANEL_SCREENS)
  screen!: MyPanelScreen;
}
