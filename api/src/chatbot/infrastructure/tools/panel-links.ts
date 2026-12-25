import { LINK, tr } from '../../application/action-texts.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';

type Query = Record<string, string | undefined>;

/**
 * Direcciones del panel. Las arma el servidor y van como botón
 * debajo de la respuesta: el modelo nunca ve ni escribe una URL ni un id.
 */
function panelUrl(path: string, query: Query = {}): string {
  const url = new URL(
    path,
    process.env['FRONTEND_URL'] || 'http://localhost:4200',
  );
  for (const [name, value] of Object.entries(query)) {
    if (value) url.searchParams.set(name, value);
  }
  return url.toString();
}

function link(
  label: (typeof LINK)[keyof typeof LINK],
  locale: ChatLocale,
  path: string,
  query?: Query,
): ChatLink {
  return { label: tr(label, locale), url: panelUrl(path, query) };
}

export const panelLinks = {
  /** La agenda en un día, con una cita abierta si se indica. */
  agenda: (
    locale: ChatLocale,
    date?: string,
    appointmentId?: string,
  ): ChatLink =>
    link(
      appointmentId ? LINK.agenda : LINK.openAgenda,
      locale,
      '/dashboard/agenda',
      { dia: date, cita: appointmentId },
    ),
  patients: (locale: ChatLocale): ChatLink =>
    link(LINK.patients, locale, '/dashboard/pacientes'),
  newPatient: (locale: ChatLocale): ChatLink =>
    link(LINK.newPatient, locale, '/dashboard/pacientes/nuevo'),
  patientFile: (locale: ChatLocale, patientId: string): ChatLink =>
    link(LINK.patientFile, locale, `/dashboard/pacientes/${patientId}`),
  registerTreatment: (locale: ChatLocale, patientId: string): ChatLink =>
    link(
      LINK.registerTreatment,
      locale,
      `/dashboard/pacientes/${patientId}/tratamiento`,
    ),
  patientQuote: (locale: ChatLocale, patientId: string): ChatLink =>
    link(
      LINK.patientQuote,
      locale,
      `/dashboard/pacientes/${patientId}/presupuesto`,
    ),
  diagnosis: (locale: ChatLocale, patientId: string): ChatLink =>
    link(
      LINK.diagnosis,
      locale,
      `/dashboard/pacientes/${patientId}/diagnostico`,
    ),
  invite: (locale: ChatLocale, patientId: string): ChatLink =>
    link(LINK.invite, locale, `/dashboard/pacientes/${patientId}/registro`),
  /** Sus presupuestos y pagos: desde ahí se cobra (efectivo o QR). */
  patientFinances: (locale: ChatLocale, patientId: string): ChatLink =>
    link(LINK.patientFinances, locale, '/dashboard/finanzas', {
      paciente: patientId,
    }),
  finances: (locale: ChatLocale): ChatLink =>
    link(LINK.finances, locale, '/dashboard/finanzas'),
  receipts: (locale: ChatLocale, from?: string, to?: string): ChatLink =>
    link(LINK.receipts, locale, '/dashboard/finanzas/recibos', {
      desde: from,
      hasta: to,
    }),
  profile: (locale: ChatLocale): ChatLink =>
    link(LINK.profile, locale, '/dashboard/perfil'),
  /** «Mi perfil», con el texto que explica para qué vincular el número. */
  linkNumberForClinic: (locale: ChatLocale): ChatLink =>
    link(LINK.linkNumberForClinic, locale, '/dashboard/perfil'),
};

/** Las pantallas del panel del paciente: las mismas de su menú. */
export const patientPanelLinks = {
  appointments: (locale: ChatLocale): ChatLink =>
    link(LINK.myAppointments, locale, '/dashboard/citas'),
  treatments: (locale: ChatLocale): ChatLink =>
    link(LINK.myTreatments, locale, '/dashboard/tratamientos'),
  payments: (locale: ChatLocale): ChatLink =>
    link(LINK.myPayments, locale, '/dashboard/pagos'),
  profile: (locale: ChatLocale): ChatLink =>
    link(LINK.myProfile, locale, '/dashboard/mis-datos'),
  guide: (locale: ChatLocale): ChatLink =>
    link(LINK.guide, locale, '/dashboard/guia'),
};

/** Las pantallas del panel del administrador: las mismas de su menú. */
export const adminPanelLinks = {
  reports: (locale: ChatLocale): ChatLink =>
    link(LINK.reports, locale, '/dashboard'),
  /** La agenda de la clínica en un día, de un doctor si se indica. */
  agenda: (locale: ChatLocale, date?: string, doctorId?: string): ChatLink =>
    link(LINK.openAgenda, locale, '/dashboard/agenda', {
      dia: date,
      doctor: doctorId,
    }),
  doctors: (locale: ChatLocale): ChatLink =>
    link(LINK.doctors, locale, '/dashboard/doctores'),
  doctorFile: (locale: ChatLocale, doctorId: string): ChatLink =>
    link(LINK.doctorFile, locale, '/dashboard/doctores', {
      vista: 'editar',
      doctor: doctorId,
    }),
  prices: (locale: ChatLocale): ChatLink =>
    link(LINK.prices, locale, '/dashboard/precios'),
  comments: (locale: ChatLocale): ChatLink =>
    link(LINK.comments, locale, '/dashboard/comentarios'),
  receipts: (locale: ChatLocale): ChatLink =>
    link(LINK.receiptNumbering, locale, '/dashboard/recibos'),
  profile: (locale: ChatLocale): ChatLink =>
    link(LINK.profile, locale, '/dashboard/perfil'),
};

const BUTTONS_NOTE =
  'El sistema ya puso esos botones debajo de este mensaje: nómbralos entre comillas dentro de la frase, no ofrezcas enviarlos ni escribas direcciones. Tú no abres pantallas ni registras nada ahí: lo hace él.';

/**
 * Los datos para el modelo más los botones que van debajo de su respuesta.
 * El modelo solo sabe cómo se llaman: sin esa nota, en los evals ofrecía
 * «¿te envío el enlace?» con el botón ya puesto, o decía que había abierto
 * la pantalla.
 */
export function withButtons(
  data: object,
  links: ChatLink[],
): ToolOutputWithLinks {
  return new ToolOutputWithLinks(
    {
      ...data,
      buttons: links.map((item) => item.label),
      buttonsNote: BUTTONS_NOTE,
    },
    links,
  );
}
