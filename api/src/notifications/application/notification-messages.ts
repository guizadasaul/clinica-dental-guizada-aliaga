import {
  CLINIC_TIMEZONE,
  CLINIC_UTC_OFFSET,
} from '../../appointments/domain/ClinicSchedule';
import type { PushMessage } from '../domain/PushMessage';
import type {
  AppointmentNotice,
  QrChargeNotice,
} from '../domain/NotificationRecipientsRepository';

/*
 * Textos de los avisos push. Se leen en la pantalla bloqueada, así que nunca
 * llevan diagnósticos ni tratamientos: solo quién, cuándo y cuánto. Español
 * neutro tuteando (la clínica es de Bolivia).
 */

/** Pantalla del panel que abre cada aviso (las rutas de /dashboard). */
const PANEL = {
  home: '/dashboard',
  agenda: '/dashboard/agenda',
  finances: '/dashboard/finanzas',
  appointments: '/dashboard/citas',
  payments: '/dashboard/pagos',
  testimonials: '/dashboard/comentarios',
  doctors: '/dashboard/doctores',
  patients: '/dashboard/pacientes',
} as const;

/** La cita abierta en la agenda del doctor, en su día. */
function agendaAt(appointment: AppointmentNotice): string {
  const params = new URLSearchParams({
    dia: clinicDateKey(appointment.start),
    cita: appointment.id,
  });
  return `${PANEL.agenda}?${params.toString()}`;
}

const DATE_KEY = new Intl.DateTimeFormat('en-CA', {
  timeZone: CLINIC_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const TIME = new Intl.DateTimeFormat('en-GB', {
  timeZone: CLINIC_TIMEZONE,
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
});
const WEEKDAY = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIMEZONE,
  weekday: 'long',
});
const DAY_MONTH = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIMEZONE,
  day: 'numeric',
  month: 'long',
});
const BS = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** YYYY-MM-DD en el huso de la clínica. */
export function clinicDateKey(instant: Date): string {
  return DATE_KEY.format(instant);
}

/** Medianoche de un YYYY-MM-DD en el huso de la clínica. */
export function clinicDayStart(dateKey: string): Date {
  return new Date(`${dateKey}T00:00:00${CLINIC_UTC_OFFSET}`);
}

/** "8:30" (hora sin el cero de adelante). */
export function clinicTime(instant: Date): string {
  return TIME.format(instant);
}

/** "hoy", "mañana" o "el martes 23 de diciembre". */
export function dayPhrase(start: Date, now: Date): string {
  const days = Math.round(
    (clinicDayStart(clinicDateKey(start)).getTime() -
      clinicDayStart(clinicDateKey(now)).getTime()) /
      86_400_000,
  );
  if (days === 0) return 'hoy';
  if (days === 1) return 'mañana';
  return `el ${WEEKDAY.format(start)} ${DAY_MONTH.format(start)}`;
}

/** "Bs. 1.250,00", igual que en la app. */
export function formatBs(amount: number): string {
  return `Bs. ${BS.format(amount)}`;
}

const DRA = /^dra\b/i;
const DR = /^dr\b/i;

/**
 * El doctor con su título y artículo: "la Dra. Marylu Aliaga", "el Dr. Ariel
 * Guizada". El nombre público ya trae el título; si no lo trae, va "Dr.".
 */
export function doctorWithArticle(name: string | null): string | null {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  if (DRA.test(trimmed)) return `la ${trimmed}`;
  if (DR.test(trimmed)) return `el ${trimmed}`;
  return `el Dr. ${trimmed}`;
}

const capitalize = (text: string) =>
  text.charAt(0).toUpperCase() + text.slice(1);

/** " con la Dra. X", o nada si no se sabe el doctor. */
const withDoctor = (name: string | null) => {
  const doctor = doctorWithArticle(name);
  return doctor ? ` con ${doctor}` : '';
};

/** Texto que viene de un formulario público: corto y en una línea. */
function clip(text: string, max = 60): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

const appointmentTag = (appointment: AppointmentNotice) =>
  `appointment-${appointment.id}`;

const when = (appointment: AppointmentNotice, now: Date) =>
  `${dayPhrase(appointment.start, now)} a las ${clinicTime(appointment.start)}`;

// ─── Doctor ────────────────────────────────────────────────────────────────

export function bookingForDoctor(
  appointment: AppointmentNotice,
  now: Date,
): PushMessage {
  return {
    title: 'Nueva cita reservada',
    body: `${appointment.patientName ?? 'Un paciente'} · ${capitalize(when(appointment, now))}`,
    url: agendaAt(appointment),
    tag: appointmentTag(appointment),
    urgency: 'high',
  };
}

export function latePaymentWithoutSlotForDoctor(
  appointment: AppointmentNotice,
): PushMessage {
  const paid =
    appointment.paymentAmount === null
      ? 'pagó la consulta'
      : `pagó ${formatBs(appointment.paymentAmount)} de la consulta`;
  return {
    title: 'Pago recibido sin horario',
    body: `${appointment.patientName ?? 'Un paciente'} ${paid} cuando su reserva ya había vencido. Ese horario ya estaba ocupado: dale otra hora.`,
    url: PANEL.patients,
    tag: appointmentTag(appointment),
    urgency: 'high',
  };
}

export function qrPaymentForDoctor(charge: QrChargeNotice): PushMessage {
  return {
    title: 'Pago recibido',
    body: `${charge.patientName} pagó ${formatBs(charge.amount)} con QR.`,
    url: PANEL.finances,
    tag: `qr-charge-${charge.id}`,
    urgency: 'high',
  };
}

/** `appointments` ya viene ordenado por hora. */
export function dailySummaryForDoctor(
  appointments: readonly AppointmentNotice[],
): PushMessage {
  const first = clinicTime(appointments[0].start);
  const body =
    appointments.length === 1
      ? `Tienes 1 cita, a las ${first}.`
      : `Tienes ${appointments.length} citas. La primera, a las ${first}.`;
  return {
    title: 'Tu día de hoy',
    body,
    url: PANEL.home,
    tag: 'daily-summary',
  };
}

// ─── Paciente ──────────────────────────────────────────────────────────────

export function bookingPaidForPatient(
  appointment: AppointmentNotice,
  now: Date,
): PushMessage {
  const paid =
    appointment.paymentAmount === null
      ? 'Recibimos tu pago.'
      : `Recibimos tu pago de ${formatBs(appointment.paymentAmount)}.`;
  return {
    title: 'Pago confirmado',
    body: `${paid} Tu cita es ${when(appointment, now)}${withDoctor(appointment.doctorName)}.`,
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
  };
}

export function appointmentScheduledForPatient(
  appointment: AppointmentNotice,
  now: Date,
): PushMessage {
  return {
    title: 'Tienes una cita nueva',
    body: `${capitalize(when(appointment, now))}${withDoctor(appointment.doctorName)}.`,
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
  };
}

export function appointmentRescheduledForPatient(
  appointment: AppointmentNotice,
  now: Date,
): PushMessage {
  return {
    title: 'Tu cita cambió de horario',
    body: `Ahora es ${when(appointment, now)}${withDoctor(appointment.doctorName)}.`,
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
  };
}

export function appointmentCancelledForPatient(
  appointment: AppointmentNotice,
  now: Date,
): PushMessage {
  return {
    title: 'Tu cita fue cancelada',
    body: `Era ${when(appointment, now)}${withDoctor(appointment.doctorName)}. Escríbenos para elegir otro horario.`,
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
  };
}

export function reminderDayBefore(appointment: AppointmentNotice): PushMessage {
  return {
    title: 'Tu cita es mañana',
    body: `A las ${clinicTime(appointment.start)}${withDoctor(appointment.doctorName)}.`,
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
  };
}

export function reminderSoon(appointment: AppointmentNotice): PushMessage {
  const doctor = doctorWithArticle(appointment.doctorName);
  return {
    title: `Tu cita es hoy a las ${clinicTime(appointment.start)}`,
    body: doctor
      ? `Con ${doctor}. Te esperamos.`
      : 'Te esperamos en la clínica.',
    url: PANEL.appointments,
    tag: appointmentTag(appointment),
    urgency: 'high',
  };
}

export function quoteSharedForPatient(quoteId: string): PushMessage {
  return {
    title: 'Tienes un presupuesto nuevo',
    body: 'Revisa los tratamientos y los precios en la app.',
    url: PANEL.payments,
    tag: `quote-${quoteId}`,
  };
}

export function qrPaymentForPatient(charge: QrChargeNotice): PushMessage {
  return {
    title: 'Pago confirmado',
    body: `Recibimos tu pago de ${formatBs(charge.amount)}. Gracias.`,
    url: PANEL.payments,
    tag: `qr-charge-${charge.id}`,
  };
}

// ─── Administrador ─────────────────────────────────────────────────────────

export function testimonialForAdmin(authorName: string): PushMessage {
  const author = clip(authorName) || 'Alguien';
  return {
    title: 'Comentario por aprobar',
    body: `${author} dejó un comentario en la web.`,
    url: PANEL.testimonials,
    tag: 'testimonials-pending',
  };
}

export function doctorActivatedForAdmin(
  doctorName: string | null,
): PushMessage {
  const doctor = doctorWithArticle(doctorName);
  return {
    title: 'Cuenta activada',
    body: doctor
      ? `${capitalize(doctor)} ya puede entrar a su panel.`
      : 'Un doctor nuevo ya puede entrar a su panel.',
    url: PANEL.doctors,
  };
}

// ─── Prueba ────────────────────────────────────────────────────────────────

export function testMessage(): PushMessage {
  return {
    title: 'Avisos activados',
    body: 'Así te van a llegar los avisos de la clínica en este dispositivo.',
    url: PANEL.home,
    tag: 'push-test',
  };
}
