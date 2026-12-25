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

export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const AGENDA_STATUSES = [
  'confirmed',
  'cancelled',
  'no_show',
  'all',
] as const;
export type AgendaStatus = (typeof AGENDA_STATUSES)[number];

/** `mine`: lo del doctor que pregunta. `all`: toda la clínica. */
export const DOCTOR_SCOPES = ['mine', 'all'] as const;
export type DoctorScope = (typeof DOCTOR_SCOPES)[number];

/** Pantallas del panel a las que el asistente puede dar un botón. */
export const PANEL_SCREENS = [
  'agenda',
  'patients',
  'new_patient',
  'patient_file',
  'patient_treatment',
  'patient_quote',
  'patient_diagnosis',
  'patient_invite',
  'patient_payments',
  'finances',
  'receipts',
  'profile',
] as const;
export type PanelScreen = (typeof PANEL_SCREENS)[number];

export class AgendaChangeLinkArgsDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'date debe tener el formato YYYY-MM-DD' })
  date?: string;
}

/**
 * Ningún DTO del doctor acepta doctorId ni patientId: el doctor es siempre el
 * autenticado, y un paciente se busca por nombre en el servidor.
 */
export class MyAgendaArgsDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'from debe tener el formato YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_REGEX, { message: 'to debe tener el formato YYYY-MM-DD' })
  to?: string;

  @IsOptional()
  @IsIn(AGENDA_STATUSES)
  status?: AgendaStatus;

  @IsOptional()
  @IsIn(DOCTOR_SCOPES)
  scope?: DoctorScope;
}

export class FreeSlotsArgsDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'from debe tener el formato YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(14)
  days?: number;
}

export class FindPatientsArgsDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  query?: string;

  @IsOptional()
  @IsBoolean()
  onlyMine?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}

/** Un paciente, por el nombre que dijo el doctor. */
export class PatientArgsDto {
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  patient!: string;
}

export class PatientPaymentsArgsDto extends PatientArgsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  limit?: number;
}

/** Cobros de la clínica entre dos días; sin fechas, los de hoy. */
export class PaymentsReceivedArgsDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'from debe tener el formato YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Matches(DATE_REGEX, { message: 'to debe tener el formato YYYY-MM-DD' })
  to?: string;
}

export class BalanceScopeArgsDto {
  @IsOptional()
  @IsIn(DOCTOR_SCOPES)
  scope?: DoctorScope;
}

export class PanelLinkArgsDto {
  @IsIn(PANEL_SCREENS)
  screen!: PanelScreen;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  patient?: string;

  @IsOptional()
  @Matches(DATE_REGEX, { message: 'date debe tener el formato YYYY-MM-DD' })
  date?: string;
}

/** Mes de las estadísticas y del ranking de tratamientos; por defecto el actual. */
export class MyMonthArgsDto {
  @IsOptional()
  @Matches(MONTH_REGEX, { message: 'month debe tener el formato YYYY-MM' })
  month?: string;
}
