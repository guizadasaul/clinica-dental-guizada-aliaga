import { CLINIC_TIME_ZONE } from '../../../shared/utils/clinic-date.util';
import { clinicWhatsappHref } from '../../../shared/utils/contact-links.util';

const DAY = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const TIME = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** "Hola, soy Ana." o, sin nombre, "Hola." */
function greeting(name: string | null | undefined): string {
  const trimmed = name?.trim();
  return trimmed ? `Hola, soy ${trimmed}.` : 'Hola.';
}

/**
 * El paciente pide cambiar o cancelar su cita por WhatsApp: el mensaje ya
 * dice qué cita es, para que la clínica no tenga que preguntar. Sin emoji
 * (wa.me los rompe).
 */
export function changeAppointmentHref(
  name: string | null | undefined,
  appointment: { appointmentDatetime: string; doctorName: string | null },
): string {
  const date = new Date(appointment.appointmentDatetime);
  const doctor = appointment.doctorName ? ` con ${appointment.doctorName}` : '';
  return clinicWhatsappHref(
    `${greeting(name)} Quiero cambiar o cancelar mi cita del ${DAY.format(date)} a las ${TIME.format(date)}${doctor}.`,
  );
}

/** "Pedir cita": el paciente ya tiene cuenta, la clínica le da el horario por WhatsApp. */
export function requestAppointmentHref(name: string | null | undefined, detail?: string): string {
  const what = detail ? `una cita ${detail}` : 'una cita';
  return clinicWhatsappHref(`${greeting(name)} Quiero pedir ${what}.`);
}

/** Para un dato de contacto que el paciente no puede cambiar solo. */
export function contactChangeHref(name: string | null | undefined, what: string): string {
  return clinicWhatsappHref(`${greeting(name)} Quiero cambiar ${what}.`);
}
