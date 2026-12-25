import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { ADMIN_SCREENS } from '../../../application/admin-texts.js';
import type { AdminScreen } from '../../../application/admin-texts.js';

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `null` es lo mismo que no mandarlo: así escribe a veces el modelo «sin
 * filtro». Se quita al validar, para que ni la herramienta ni los servicios
 * reciban un null.
 */
const NullAsAbsent = (): PropertyDecorator =>
  Transform(({ value }: { value: unknown }) => value ?? undefined);

/** El admin puede filtrar por cualquier doctor (CLI-64/65): doctorId opcional. */
export class ClinicReportArgsDto {
  @Matches(DATE_REGEX, { message: 'from debe tener el formato YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_REGEX, { message: 'to debe tener el formato YYYY-MM-DD' })
  to!: string;

  @NullAsAbsent()
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

export class ClinicAgendaArgsDto {
  @IsOptional()
  @Matches(DATE_REGEX, { message: 'date debe tener el formato YYYY-MM-DD' })
  date?: string;

  @NullAsAbsent()
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

export class TopTreatmentsArgsDto extends ClinicReportArgsDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  limit?: number;
}

/** Sin doctorId, la lista; con él, ese doctor y su horario. */
export class ClinicDoctorsArgsDto {
  @NullAsAbsent()
  @IsOptional()
  @IsUUID()
  doctorId?: string;
}

export class AssistantUsageArgsDto {
  @Matches(DATE_REGEX, { message: 'from debe tener el formato YYYY-MM-DD' })
  from!: string;

  @Matches(DATE_REGEX, { message: 'to debe tener el formato YYYY-MM-DD' })
  to!: string;
}

export class AdminPanelLinkArgsDto {
  @IsIn(ADMIN_SCREENS)
  screen!: AdminScreen;
}
