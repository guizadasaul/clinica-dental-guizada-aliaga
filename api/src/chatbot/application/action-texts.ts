import { CLINIC_TIMEZONE } from '../../appointments/domain/ClinicSchedule';
import type { ChatActionKind } from '../domain/ChatAction';
import type { ChatLocale } from '../domain/ChatLocale';

/**
 * Textos de las tarjetas de propuesta. Los arma el servidor (no el modelo ni
 * el navegador): lo que el doctor lee es lo que quedó guardado para ejecutar,
 * y las horas van siempre en el huso de la clínica. Cada texto va en sus tres
 * idiomas en la misma línea, para que ninguno quede sin traducir.
 */
type Localized = Record<ChatLocale, string>;

function l(es: string, en: string, pt: string): Localized {
  return { es, en, pt };
}

/** El texto en el idioma pedido; español si no existe. */
export function tr(text: Localized, locale: ChatLocale = 'es'): string {
  return text[locale] ?? text.es;
}

interface KindTexts {
  /** Qué es la propuesta (encabezado de la tarjeta). */
  title: Localized;
  /** El botón: verbo y objeto. */
  confirm: Localized;
  /** Lo que dice la tarjeta cuando quedó hecho. */
  done: Localized;
}

export const KIND_TEXTS: Record<ChatActionKind, KindTexts> = {
  appointment_create: {
    title: l('Cita nueva', 'New appointment', 'Nova consulta'),
    confirm: l('Agendar cita', 'Schedule appointment', 'Agendar consulta'),
    done: l('Cita agendada', 'Appointment scheduled', 'Consulta agendada'),
  },
  appointment_reschedule: {
    title: l('Cambio de horario', 'Time change', 'Mudança de horário'),
    confirm: l(
      'Reprogramar cita',
      'Reschedule appointment',
      'Reagendar consulta',
    ),
    done: l(
      'Cita reprogramada',
      'Appointment rescheduled',
      'Consulta reagendada',
    ),
  },
  appointment_cancel: {
    title: l('Cancelar una cita', 'Cancel an appointment', 'Cancelar consulta'),
    confirm: l('Cancelar cita', 'Cancel appointment', 'Cancelar consulta'),
    done: l('Cita cancelada', 'Appointment cancelled', 'Consulta cancelada'),
  },
  appointment_no_show: {
    title: l('No asistió a su cita', 'Missed appointment', 'Não compareceu'),
    confirm: l(
      'Marcar que no asistió',
      'Mark as no-show',
      'Marcar que não compareceu',
    ),
    done: l(
      'Marcada como «No asistió»',
      'Marked as no-show',
      'Marcada como «Não compareceu»',
    ),
  },
  appointment_undo_no_show: {
    title: l('Sí asistió a su cita', 'Did attend', 'Compareceu, sim'),
    confirm: l(
      'Deshacer «No asistió»',
      'Undo no-show',
      'Desfazer «Não compareceu»',
    ),
    done: l(
      'La cita vuelve a estar confirmada',
      'The appointment is confirmed again',
      'A consulta volta a estar confirmada',
    ),
  },
  time_block_create: {
    title: l('Horario reservado', 'Blocked time', 'Horário reservado'),
    confirm: l('Reservar horario', 'Block time', 'Reservar horário'),
    done: l('Horario reservado', 'Time blocked', 'Horário reservado'),
  },
  time_block_delete: {
    title: l('Quitar una reserva', 'Remove a block', 'Remover uma reserva'),
    confirm: l('Quitar reserva', 'Remove block', 'Remover reserva'),
    done: l('Reserva quitada', 'Block removed', 'Reserva removida'),
  },
};

/** Etiquetas de las filas de la tarjeta. */
export const FIELD = {
  patient: l('Paciente', 'Patient', 'Paciente'),
  when: l('Día y hora', 'Date and time', 'Dia e hora'),
  currentWhen: l('Cita actual', 'Current appointment', 'Consulta atual'),
  newWhen: l('Nuevo horario', 'New time', 'Novo horário'),
  duration: l('Duración', 'Duration', 'Duração'),
  treatment: l('Tratamiento', 'Treatment', 'Tratamento'),
  notes: l('Nota', 'Note', 'Nota'),
  reason: l('Motivo', 'Reason', 'Motivo'),
  from: l('Desde', 'From', 'De'),
  until: l('Hasta', 'Until', 'Até'),
};

/** La consecuencia de confirmar, en una línea. */
export const NOTE = {
  notifiesPatient: l(
    'Se le avisa al paciente si tiene activados los avisos.',
    'The patient is notified if they have alerts turned on.',
    'O paciente é avisado se tiver os avisos ativados.',
  ),
  walkIn: l(
    'Paciente sin cita: se registra ahora y no se le envía aviso.',
    'Walk-in patient: registered now, no notification is sent.',
    'Paciente sem consulta: é registrado agora e não recebe aviso.',
  ),
  outsideHours: l(
    'Queda fuera de tu horario de atención.',
    'It is outside your working hours.',
    'Fica fora do seu horário de atendimento.',
  ),
  cancelFreesSlot: l(
    'El horario queda libre. Se le avisa al paciente si tiene activados los avisos.',
    'The time becomes available. The patient is notified if they have alerts turned on.',
    'O horário fica livre. O paciente é avisado se tiver os avisos ativados.',
  ),
  cancelPaidWeb: l(
    'Es una consulta reservada y pagada por la web: cancelarla no devuelve el pago.',
    'This visit was booked and paid online: cancelling it does not refund the payment.',
    'É uma consulta reservada e paga pelo site: cancelar não devolve o pagamento.',
  ),
  noShow: l(
    'Deja de contar como visita del paciente.',
    "It stops counting as one of the patient's visits.",
    'Deixa de contar como visita do paciente.',
  ),
  undoNoShow: l(
    'La cita vuelve a contar como confirmada.',
    'The appointment counts as confirmed again.',
    'A consulta volta a contar como confirmada.',
  ),
  block: l(
    'En ese horario no se podrán agendar citas.',
    'No appointments can be scheduled in that time.',
    'Nesse horário não será possível agendar consultas.',
  ),
  unblock: l(
    'El horario vuelve a quedar disponible.',
    'The time becomes available again.',
    'O horário volta a ficar disponível.',
  ),
};

/**
 * Lo que contesta el asistente cuando le piden un cambio en la agenda desde
 * donde solo consulta (WhatsApp, o con las acciones apagadas). El link a la
 * agenda va debajo.
 */
export const AGENDA_IN_PANEL = l(
  'Eso se hace en tu agenda del panel: desde aquí solo puedo consultar. Te dejo el link abajo.',
  'That is done in your schedule in the panel: from here I can only look things up. Here is the link below.',
  'Isso se faz na sua agenda do painel: por aqui só posso consultar. Deixo o link abaixo.',
);

/** Texto de los botones que abren una pantalla del panel. */
export const LINK = {
  agenda: l('Ver en la agenda', 'See it in the schedule', 'Ver na agenda'),
  openAgenda: l('Abrir la agenda', 'Open the schedule', 'Abrir a agenda'),
  patients: l('Ver los pacientes', 'See the patients', 'Ver os pacientes'),
  patientFile: l('Abrir la ficha', 'Open the record', 'Abrir a ficha'),
  patientFinances: l(
    'Ver sus pagos',
    'See their payments',
    'Ver os pagamentos',
  ),
  patientQuote: l('Ver su presupuesto', 'See their quote', 'Ver o orçamento'),
  diagnosis: l(
    'Abrir su diagnóstico',
    'Open their diagnosis',
    'Abrir o diagnóstico',
  ),
  registerTreatment: l(
    'Registrar un tratamiento',
    'Record a treatment',
    'Registrar um tratamento',
  ),
  invite: l('Enviar su registro', 'Send their sign-up', 'Enviar o registro'),
  newPatient: l(
    'Registrar paciente nuevo',
    'Register a new patient',
    'Registrar paciente novo',
  ),
  finances: l('Abrir Finanzas', 'Open Finances', 'Abrir Finanças'),
  receipts: l('Ver los recibos', 'See the receipts', 'Ver os recibos'),
  profile: l('Abrir mi perfil', 'Open my profile', 'Abrir meu perfil'),
};

/** Lo que dice la tarjeta según cómo terminó. */
export const OUTCOME = {
  expired: l(
    'Esta propuesta venció. Pídemela otra vez.',
    'This proposal expired. Ask me again.',
    'Esta proposta expirou. Peça de novo.',
  ),
  discarded: l('Descartada.', 'Discarded.', 'Descartada.'),
  executing: l('Guardando…', 'Saving…', 'Salvando…'),
  pending: l(
    'Falta que confirmes.',
    'Waiting for you to confirm.',
    'Falta você confirmar.',
  ),
  unexpected: l(
    'No pudimos confirmar si se guardó. Revísalo en el panel antes de intentarlo otra vez.',
    "We couldn't confirm whether it was saved. Check the panel before trying again.",
    'Não conseguimos confirmar se foi salvo. Confira no painel antes de tentar de novo.',
  ),
  gone: l(
    'Eso ya no existe o cambió mientras tanto. Pídemelo otra vez.',
    'That no longer exists or changed in the meantime. Ask me again.',
    'Isso não existe mais ou mudou nesse meio-tempo. Peça de novo.',
  ),
  nothingSaved: l(
    'No se guardó nada.',
    'Nothing was saved.',
    'Nada foi salvo.',
  ),
};

const LOCALE_TAG: Record<ChatLocale, string> = {
  es: 'es-BO',
  en: 'en-GB',
  pt: 'pt-BR',
};

function clinicYear(instant: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
  }).format(instant);
}

function dateTime(
  instant: Date,
  locale: ChatLocale,
  now: Date,
  width: 'long' | 'short',
): string {
  // El año solo cuando no es el actual: «martes, 29 de diciembre, 10:30».
  const year = clinicYear(instant) === clinicYear(now) ? undefined : 'numeric';
  return new Intl.DateTimeFormat(LOCALE_TAG[locale] ?? LOCALE_TAG.es, {
    timeZone: CLINIC_TIMEZONE,
    weekday: width,
    day: 'numeric',
    month: width,
    year,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant);
}

/** Día y hora completos, en el huso de la clínica («martes, 29 de diciembre, 10:30»). */
export function longDateTime(
  instant: Date,
  locale: ChatLocale = 'es',
  now: Date = new Date(),
): string {
  return dateTime(instant, locale, now, 'long');
}

/** Día y hora cortos, para el resultado («mar, 29 dic, 10:30»). */
export function shortDateTime(
  instant: Date,
  locale: ChatLocale = 'es',
  now: Date = new Date(),
): string {
  return dateTime(instant, locale, now, 'short');
}

export function minutesLabel(minutes: number): string {
  return `${minutes} min`;
}
