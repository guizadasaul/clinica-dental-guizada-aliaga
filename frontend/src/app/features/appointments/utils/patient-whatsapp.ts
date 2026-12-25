import { CLINIC_TIME_ZONE } from '../../../shared/utils/clinic-date.util';
import { clinicWhatsappHref, whatsappHref } from '../../../shared/utils/contact-links.util';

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

/** El doctor al que el paciente le escribe: el de su cita, con el número de su perfil. */
export interface DoctorContact {
  name: string | null;
  /** En E.164. null: no tiene un número al que escribirle. */
  whatsapp: string | null;
}

/** Lo que una cita dice de su doctor. */
interface AppointmentDoctor {
  doctorName: string | null;
  doctorWhatsapp?: string | null;
}

/**
 * El mensaje va al WhatsApp del doctor: es quien mueve la cita. Si no tiene
 * un número al que escribirle, va al de la clínica, donde el asistente dice
 * cómo seguir; ahí sí hace falta nombrar al doctor. Sin emoji (wa.me los
 * rompe).
 */
function toDoctor(
  doctor: DoctorContact | null | undefined,
  message: (withDoctor: string) => string,
): string {
  return (
    whatsappHref(doctor?.whatsapp, message('')) ??
    clinicWhatsappHref(message(doctor?.name ? ` con ${doctor.name}` : ''))
  );
}

/**
 * Con quién se atiende el paciente: el doctor de su próxima cita o, si no
 * tiene, el de su última visita. Primero uno al que se le pueda escribir.
 * `upcoming` viene con la más cercana primero y `past`, con la más reciente.
 */
export function usualDoctor(
  upcoming: readonly AppointmentDoctor[] | null | undefined,
  past: readonly AppointmentDoctor[] | null | undefined,
): DoctorContact | null {
  const appointments = [...(upcoming ?? []), ...(past ?? [])];
  const known =
    appointments.find((a) => a.doctorWhatsapp) ?? appointments.find((a) => a.doctorName);
  return known ? { name: known.doctorName, whatsapp: known.doctorWhatsapp ?? null } : null;
}

/** El nombre del doctor al que le llega el pedido; null si va a la clínica. */
export function reachableDoctorName(doctor: DoctorContact | null | undefined): string | null {
  return doctor?.whatsapp && whatsappHref(doctor.whatsapp) ? doctor.name : null;
}

/**
 * El paciente pide cambiar o cancelar su cita por WhatsApp: el mensaje ya
 * dice qué cita es, para que su doctor no tenga que preguntar.
 */
export function changeAppointmentHref(
  name: string | null | undefined,
  appointment: AppointmentDoctor & { appointmentDatetime: string },
): string {
  const date = new Date(appointment.appointmentDatetime);
  const when = `${DAY.format(date)} a las ${TIME.format(date)}`;
  return toDoctor(
    { name: appointment.doctorName, whatsapp: appointment.doctorWhatsapp ?? null },
    (withDoctor) => `${greeting(name)} Quiero cambiar o cancelar mi cita del ${when}${withDoctor}.`,
  );
}

/**
 * "Pedir cita": el paciente ya tiene cuenta y la cita se la da su doctor por
 * WhatsApp. `when`: el día y la hora que eligió, si eligió ("el lunes 4 a las
 * 09:00").
 */
export function requestAppointmentHref(
  name: string | null | undefined,
  doctor?: DoctorContact | null,
  when?: string,
): string {
  const day = when ? ` ${when}` : '';
  return toDoctor(
    doctor,
    (withDoctor) => `${greeting(name)} Quiero pedir una cita${withDoctor}${day}.`,
  );
}

/** Para un dato de contacto que el paciente no puede cambiar solo. */
export function contactChangeHref(name: string | null | undefined, what: string): string {
  return clinicWhatsappHref(`${greeting(name)} Quiero cambiar ${what}.`);
}
