import { clinicToday } from '../../../shared/utils/clinic-date.util';

/** Error de la fecha en que se tomó (YYYY-MM-DD), o null si está bien. */
export function takenDateError(value: string): string | null {
  if (!value) {
    return 'Elige la fecha en que se tomó.';
  }
  return value > clinicToday() ? 'La fecha no puede ser futura.' : null;
}
