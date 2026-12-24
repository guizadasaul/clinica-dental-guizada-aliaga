import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { DATE_REGEX, TIME_REGEX } from './doctor-tool-args.dto.js';

export const APPOINTMENT_CHANGES = [
  'reschedule',
  'cancel',
  'no_show',
  'undo_no_show',
] as const;
export type AppointmentChange = (typeof APPOINTMENT_CHANGES)[number];

export const TIME_BLOCK_ACTIONS = ['block', 'unblock'] as const;
export type TimeBlockAction = (typeof TIME_BLOCK_ACTIONS)[number];

const DATE_MESSAGE = 'la fecha debe tener el formato YYYY-MM-DD';
const TIME_MESSAGE = 'la hora debe tener el formato HH:mm';
const MIN_DURATION = 5;
const MAX_DURATION = 480;

/**
 * Lo que el modelo puede pedir que se proponga. Nunca un id: el paciente va
 * por nombre y la cita se busca en la agenda del propio doctor. Estos datos
 * solo arman la tarjeta; nada se guarda hasta que el doctor confirma.
 */
export class ProposeAppointmentArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  patient!: string;

  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  date!: string;

  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  time!: string;

  @IsOptional()
  @IsInt()
  @Min(MIN_DURATION)
  @Max(MAX_DURATION)
  durationMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  treatment?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;

  @IsOptional()
  @IsBoolean()
  walkIn?: boolean;
}

export class ProposeAppointmentChangeArgsDto {
  @IsIn(APPOINTMENT_CHANGES)
  action!: AppointmentChange;

  @IsString()
  @MinLength(2)
  @MaxLength(80)
  patient!: string;

  /** Día de la cita que se quiere cambiar, si el paciente tiene más de una. */
  @IsOptional()
  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  date?: string;

  /** Su hora, si tiene dos el mismo día. */
  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  time?: string;

  @IsOptional()
  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  newDate?: string;

  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  newTime?: string;

  @IsOptional()
  @IsInt()
  @Min(MIN_DURATION)
  @Max(MAX_DURATION)
  durationMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  reason?: string;
}

export class ProposeTimeBlockArgsDto {
  @IsIn(TIME_BLOCK_ACTIONS)
  action!: TimeBlockAction;

  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  date!: string;

  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  from?: string;

  @IsOptional()
  @Matches(TIME_REGEX, { message: TIME_MESSAGE })
  to?: string;

  /** Último día de una reserva de varios días (vacaciones, un curso). */
  @IsOptional()
  @Matches(DATE_REGEX, { message: DATE_MESSAGE })
  endDate?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  reason?: string;
}
