import { CLINIC_TIME_ZONE, clinicDayDiff, clinicToday } from '../../../shared/utils/clinic-date.util';
import { longDate } from './panel-text';

const TIME = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

function dayText(iso: string, now: Date): string {
  switch (clinicDayDiff(iso, now)) {
    case 0:
      return 'hoy';
    case 1:
      return 'mañana';
    default:
      return `el ${longDate(clinicToday(new Date(iso)))}`;
  }
}

/** El titular del Inicio del paciente: cuándo es su próxima cita ("…es mañana a las 10:00."). */
export function patientHeadline(nextAppointmentIso: string | null, now: Date = new Date()): string {
  if (nextAppointmentIso === null) {
    return 'No tienes citas programadas.';
  }
  return `Tu próxima cita es ${dayText(nextAppointmentIso, now)} a las ${TIME.format(new Date(nextAppointmentIso))}.`;
}
