import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../appointments/models/appointment.model';
import { appointmentPatientLabel } from '../../appointments/models/appointment-patient-label';
import { weekdayOf } from '../../appointments/models/clinic-schedule.util';
import { WEEKDAY_LABELS } from '../../../shared/utils/schedule-blocks.util';
import {
  addClinicDays,
  agendaDayLink,
  appointmentCountText,
  clinicMinuteOf,
  clinicTime,
  dayAppointments,
  hasPatientName,
  openRangesOf,
  panelMoney,
  patientFacts,
  scheduleRangesOf,
  scheduleRangesText,
} from './day-band';
import type {
  DayAppointment,
  DayBalance,
  DayClockState,
  DayLink,
  DayPatientData,
  DayRange,
  Instant,
  PatientFacts,
} from './day-band';

/**
 * Lo que acompaña a la franja del Inicio del doctor: el titular del día, la
 * línea de la próxima jornada, la lista "Para resolver hoy", la semana y el
 * bloque elegido por defecto. Funciones puras, en hora de Bolivia.
 */

const AGENDA_ROUTE = '/dashboard/agenda';
const FINANCES_ROUTE = '/dashboard/finanzas';
const PATIENTS_ROUTE = '/dashboard/pacientes';
const PROFILE_ROUTE = '/dashboard/perfil';
/** Días que trae la agenda del Inicio, hoy incluido. */
const WEEK_DAYS = 7;
/** La escala de las barras nunca baja de esto: un día con una cita no parece lleno. */
const WEEK_MIN_SCALE = 4;
const RESOLVE_MAX_ROWS = 5;
/** Cantidades y ordinales van en palabras hasta diez; desde 11, en cifras. */
const WORDS_UP_TO = 10;

const NUMBER_WORDS = [
  'cero',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
];

const ORDINALS = [
  '',
  'primera',
  'segunda',
  'tercera',
  'cuarta',
  'quinta',
  'sexta',
  'séptima',
  'octava',
  'novena',
  'décima',
];

const UPCOMING_STATES: ReadonlySet<DayClockState> = new Set<DayClockState>(['next', 'later']);

/** Lo mismo que recibe la franja: el día, el horario de la semana, la agenda y la hora. */
export interface DaySummaryInput {
  /** Hoy, "YYYY-MM-DD" en Bolivia. */
  readonly date: string;
  /** El horario de la semana entera; null si no se pudo cargar. */
  readonly schedule: readonly DoctorScheduleBlock[] | null;
  /** La respuesta de la agenda tal cual (7 días, cualquier estado). */
  readonly appointments: readonly AppointmentAgendaItem[];
  readonly now: Instant;
  /**
   * Horas apartadas por el doctor (las de hoy); null o ausente = no cargaron y
   * el titular no las descuenta.
   */
  readonly timeBlocks?: readonly TimeBlock[] | null;
}

/** `one` es la forma de 1 que pide la frase: "una" cita, "un" paciente, "uno" no asistió. */
function countWord(count: number, one: string): string {
  if (count === 1) {
    return one;
  }
  return count <= WORDS_UP_TO ? NUMBER_WORDS[count] : String(count);
}

/** "Jueves". */
function weekdayLabel(date: string): string {
  return WEEKDAY_LABELS[weekdayOf(date)];
}

function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10));
}

/** "jueves 24". */
function dayName(date: string): string {
  return `${weekdayLabel(date).toLowerCase()} ${dayOfMonth(date)}`;
}

function isUpcoming(a: DayAppointment): boolean {
  return UPCOMING_STATES.has(a.state);
}

/** La cita en curso; si hay dos a la vez, la que empezó última. */
function currentOf(day: readonly DayAppointment[]): DayAppointment | undefined {
  let current: DayAppointment | undefined;
  for (const a of day) {
    if (a.state === 'now') {
      current = a;
    }
  }
  return current;
}

// ─── Próximo día de atención ────────────────────────────────────────────────

interface UpcomingDay {
  readonly date: string;
  /** Días desde hoy: 1 = mañana. */
  readonly offset: number;
  readonly ranges: readonly DayRange[];
  readonly appointments: readonly DayAppointment[];
}

/** El primer día siguiente, dentro de la semana ya cargada, en que atiende o tiene citas. */
function nextWorkingDay(input: DaySummaryInput): UpcomingDay | null {
  for (let offset = 1; offset < WEEK_DAYS; offset++) {
    const date = addClinicDays(input.date, offset);
    const ranges = input.schedule ? scheduleRangesOf(input.schedule, date) : [];
    const appointments = dayAppointments(input.appointments, date, input.now);
    if (ranges.length > 0 || appointments.length > 0) {
      return { date, offset, ranges, appointments };
    }
  }
  return null;
}

// ─── Titular del día ────────────────────────────────────────────────────────

export type DayHeadlineKind =
  | 'before'
  | 'ongoing'
  | 'between'
  | 'done'
  | 'free'
  | 'free_over'
  | 'blocked'
  | 'day_off'
  | 'no_schedule'
  | 'no_appointments';

export interface DayHeadlineAction {
  readonly label: string;
  readonly link: DayLink;
}

/** El `h1` del Inicio: "Vas en la tercera de cinco. Terminas a las 11:30." */
export interface DayHeadline {
  readonly kind: DayHeadlineKind;
  /** La primera frase, en tinta. */
  readonly lead: string;
  /** La segunda, más suave; null si no hay. */
  readonly rest: string | null;
  /** Las dos juntas. */
  readonly text: string;
  /** "Cargar mi horario", solo si no hay horario en ningún día. */
  readonly action: DayHeadlineAction | null;
}

function headline(
  kind: DayHeadlineKind,
  lead: string,
  rest: string | null = null,
  action: DayHeadlineAction | null = null,
): DayHeadline {
  return { kind, lead, rest, text: rest === null ? lead : `${lead} ${rest}`, action };
}

function beforeHeadline(day: readonly DayAppointment[], first: DayAppointment): DayHeadline {
  const time = clinicTime(first.startMin);
  const named = hasPatientName(first.item);
  const name = appointmentPatientLabel(first.item);
  if (day.length === 1) {
    const rest = named ? `Es a las ${time}, con ${name}.` : `Es a las ${time}.`;
    return headline('before', 'Hoy tienes una cita.', rest);
  }
  const rest = named ? `Empiezas a las ${time} con ${name}.` : `Empiezas a las ${time}.`;
  return headline('before', `Hoy tienes ${countWord(day.length, 'una')} citas.`, rest);
}

function positionText(position: number, total: number): string {
  const outOf = countWord(total, 'una');
  if (position === total) {
    return `Vas en la última de ${outOf}.`;
  }
  return position <= WORDS_UP_TO
    ? `Vas en la ${ORDINALS[position]} de ${outOf}.`
    : `Vas en la cita ${position} de ${outOf}.`;
}

function ongoingHeadline(day: readonly DayAppointment[], current: DayAppointment): DayHeadline {
  const ends = Math.max(...day.map((a) => a.endMin));
  const rest = `Terminas a las ${clinicTime(ends)}.`;
  if (day.length === 1) {
    return headline('ongoing', 'Estás con tu única cita de hoy.', rest);
  }
  return headline('ongoing', positionText(day.indexOf(current) + 1, day.length), rest);
}

function betweenHeadline(
  day: readonly DayAppointment[],
  next: DayAppointment,
  started: number,
): DayHeadline {
  const time = clinicTime(next.startMin);
  const lead = `Llevas ${countWord(started, 'una')} de ${countWord(day.length, 'una')}.`;
  const rest = hasPatientName(next.item)
    ? `Sigue ${appointmentPatientLabel(next.item)} a las ${time}.`
    : `Sigue tu cita de las ${time}.`;
  return headline('between', lead, rest);
}

function attendanceText(attended: number, missed: number): string {
  if (attended === 0) {
    return missed === 1
      ? 'Tu paciente de hoy no asistió.'
      : `Ninguno de tus ${countWord(missed, 'un')} pacientes asistió.`;
  }
  const patients = attended === 1 ? 'un paciente' : `${countWord(attended, 'un')} pacientes`;
  if (missed === 0) {
    return `Atendiste a ${patients}.`;
  }
  return missed === 1
    ? `Atendiste a ${patients} y uno no asistió.`
    : `Atendiste a ${patients} y ${countWord(missed, 'uno')} no asistieron.`;
}

function doneHeadline(day: readonly DayAppointment[]): DayHeadline {
  const missed = day.filter((a) => a.state === 'no_show').length;
  return headline('done', 'Terminaste por hoy.', attendanceText(day.length - missed, missed));
}

/** Las cuentas incluyen cada bloque de la franja, también los "No asistió". */
function busyHeadline(day: readonly DayAppointment[]): DayHeadline {
  const current = currentOf(day);
  if (current) {
    return ongoingHeadline(day, current);
  }
  const next = day.find((a) => a.state === 'next');
  if (!next) {
    return doneHeadline(day);
  }
  const started = day.filter((a) => !isUpcoming(a)).length;
  return started === 0 ? beforeHeadline(day, next) : betweenHeadline(day, next, started);
}

function dayOffHeadline(input: DaySummaryInput): DayHeadline {
  const next = nextWorkingDay(input);
  if (!next) {
    return headline('day_off', 'Hoy no atiendes.');
  }
  const starts = [...next.ranges.map((r) => r.start), ...next.appointments.map((a) => a.startMin)];
  const when = next.offset === 1 ? 'mañana' : `el ${dayName(next.date)}`;
  const rest = `Vuelves ${when} a las ${clinicTime(Math.min(...starts))}.`;
  return headline('day_off', 'Hoy no atiendes.', rest);
}

function emptyHeadline(input: DaySummaryInput): DayHeadline {
  if (input.schedule === null) {
    // El horario no cargó: no se afirma "Hoy no atiendes" ni "Atiendes de…".
    return headline('no_appointments', 'Hoy no tienes citas.');
  }
  if (input.schedule.length === 0) {
    return headline('no_schedule', 'Todavía no cargaste tu horario de atención.', null, {
      label: 'Cargar mi horario',
      link: { route: PROFILE_ROUTE, queryParams: { editar: 'horario' } },
    });
  }
  const ranges = scheduleRangesOf(input.schedule, input.date);
  // Sin las horas bloqueadas (si cargaron), lo que de verdad queda del horario de hoy.
  const open = input.timeBlocks ? openRangesOf(ranges, input.timeBlocks, input.date) : ranges;
  const closes = open.at(-1) ?? ranges.at(-1);
  if (closes === undefined) {
    return dayOffHeadline(input);
  }
  if (clinicMinuteOf(input.now, input.date) >= closes.end) {
    return headline('free_over', 'Hoy no tuviste citas.');
  }
  if (open.length === 0) {
    return headline('blocked', 'Hoy no tienes citas.', 'Tu horario de hoy está bloqueado.');
  }
  return headline('free', 'Hoy no tienes citas.', `Atiendes ${scheduleRangesText(open)}.`);
}

/** El titular del día según el reloj; con el día vacío, según el horario. */
export function buildDayHeadline(input: DaySummaryInput): DayHeadline {
  const day = dayAppointments(input.appointments, input.date, input.now);
  return day.length === 0 ? emptyHeadline(input) : busyHeadline(day);
}

// ─── Línea de la próxima jornada ────────────────────────────────────────────

export type NextDayKind = 'appointments' | 'open' | 'nothing';

/** La línea que adelanta el próximo día cuando hoy ya no queda nadie por atender. */
export interface NextDayLine {
  /** Con citas, con horario y aún sin citas, o nada en la semana. */
  readonly kind: NextDayKind;
  readonly date: string | null;
  readonly text: string;
  readonly linkLabel: string;
  readonly link: DayLink;
}

/** "Mañana, jueves 24" o "El lunes 28". */
function dayLead(day: UpcomingDay): string {
  return day.offset === 1 ? `Mañana, ${dayName(day.date)}` : `El ${dayName(day.date)}`;
}

function bookedDayText(day: UpcomingDay): string {
  const first = day.appointments[0];
  const named = hasPatientName(first.item);
  const name = appointmentPatientLabel(first.item);
  const from = clinicTime(first.startMin);
  if (day.appointments.length === 1) {
    const one = `${dayLead(day)}: 1 cita, a las ${from}`;
    return named ? `${one}, con ${name}.` : `${one}.`;
  }
  const to = clinicTime(Math.max(...day.appointments.map((a) => a.endMin)));
  const many = `${dayLead(day)}: ${day.appointments.length} citas, de ${from} a ${to}.`;
  return named ? `${many} Empiezas con ${name}.` : many;
}

function bookedDayLine(day: UpcomingDay): NextDayLine {
  return {
    kind: 'appointments',
    date: day.date,
    text: bookedDayText(day),
    linkLabel:
      day.offset === 1
        ? 'Ver la agenda de mañana'
        : `Ver la agenda del ${weekdayLabel(day.date).toLowerCase()}`,
    link: agendaDayLink(day.date),
  };
}

function openDayLine(day: UpcomingDay): NextDayLine {
  const lead = day.offset === 1 ? `${dayLead(day)},` : dayLead(day);
  return {
    kind: 'open',
    date: day.date,
    text: `${lead} atiendes ${scheduleRangesText(day.ranges)}. Todavía no tienes citas.`,
    linkLabel: 'Agendar una cita',
    link: agendaDayLink(day.date),
  };
}

/**
 * La línea de la próxima jornada, o null mientras hoy quede alguien por
 * atender (en curso o por venir).
 */
export function buildNextDayLine(input: DaySummaryInput): NextDayLine | null {
  const today = dayAppointments(input.appointments, input.date, input.now);
  if (today.some((a) => a.state === 'now' || isUpcoming(a))) {
    return null;
  }
  const next = nextWorkingDay(input);
  if (!next) {
    return {
      kind: 'nothing',
      date: null,
      text: 'No tienes citas en los próximos 7 días.',
      linkLabel: 'Abrir la agenda',
      link: { route: AGENDA_ROUTE, queryParams: null },
    };
  }
  return next.appointments.length > 0 ? bookedDayLine(next) : openDayLine(next);
}

// ─── Lista "Para resolver hoy" ──────────────────────────────────────────────

/** La agenda, la hora y lo que cargó aparte (saldos y fichas; null = no cargó). */
export interface DayPatientsInput extends DayPatientData {
  readonly date: string;
  readonly appointments: readonly AppointmentAgendaItem[];
  readonly now: Instant;
}

export type ResolveRowKind = 'no_diagnosis' | 'owes' | 'owes_more';

export interface ResolveRow {
  readonly key: string;
  readonly kind: ResolveRowKind;
  /** null en la fila que resume a los deudores que no entraron. */
  readonly patientId: string | null;
  /** El nombre, que va resaltado; null en la fila resumen. */
  readonly name: string | null;
  /** Lo que sigue al nombre: "se fue sin diagnóstico." */
  readonly text: string;
  /** Nombre y texto juntos. */
  readonly fullText: string;
  /** "Registrar", "Cobrar" o "Ver". */
  readonly actionLabel: string;
  /** "Registrar diagnóstico de Wilson Choque". */
  readonly actionAriaLabel: string;
  readonly link: DayLink;
}

/** Texto de la lista cuando no hay filas. */
export const RESOLVE_EMPTY_TEXT = 'Nada pendiente con los pacientes de hoy.';

interface PatientVisit {
  readonly patientId: string;
  /** Su primera cita de hoy entre las que cuentan. */
  readonly visit: DayAppointment;
}

/** Dos citas del mismo paciente salen en una sola fila; los invitados no tienen ficha. */
function firstPerPatient(list: readonly DayAppointment[]): PatientVisit[] {
  const visits = new Map<string, DayAppointment>();
  for (const a of list) {
    const patientId = a.item.patientId;
    if (patientId !== null && !visits.has(patientId)) {
      visits.set(patientId, a);
    }
  }
  return [...visits].map(([patientId, visit]) => ({ patientId, visit }));
}

function diagnosisRow(entry: PatientVisit): ResolveRow {
  const name = appointmentPatientLabel(entry.visit.item);
  const text = 'se fue sin diagnóstico.';
  return {
    key: `diagnostico-${entry.patientId}`,
    kind: 'no_diagnosis',
    patientId: entry.patientId,
    name,
    text,
    fullText: `${name} ${text}`,
    actionLabel: 'Registrar',
    actionAriaLabel: `Registrar diagnóstico de ${name}`,
    link: {
      route: `${PATIENTS_ROUTE}/${entry.patientId}/diagnostico`,
      queryParams: { modo: 'registrar' },
    },
  };
}

function debtRow(entry: PatientVisit, facts: PatientFacts): ResolveRow {
  const name = appointmentPatientLabel(entry.visit.item);
  const money = panelMoney(facts.owedBy(entry.patientId));
  const text = isUpcoming(entry.visit)
    ? `viene a las ${clinicTime(entry.visit.startMin)} y debe ${money}.`
    : `debe ${money}.`;
  return {
    key: `saldo-${entry.patientId}`,
    kind: 'owes',
    patientId: entry.patientId,
    name,
    text,
    fullText: `${name} ${text}`,
    actionLabel: 'Cobrar',
    actionAriaLabel: `Cobrar a ${name}`,
    link: { route: FINANCES_ROUTE, queryParams: { paciente: entry.patientId } },
  };
}

/** La fila que resume a los deudores que no entraron: "Y 3 pacientes más de hoy deben Bs. …". */
function debtSummaryRow(
  rest: readonly PatientVisit[],
  facts: PatientFacts,
  alone: boolean,
): ResolveRow {
  let total = 0;
  for (const entry of rest) {
    total += facts.owedBy(entry.patientId);
  }
  const who = alone ? `${rest.length} pacientes de hoy` : `Y ${rest.length} pacientes más de hoy`;
  const text = `${who} deben ${panelMoney(total)}`;
  return {
    key: 'saldo-resto',
    kind: 'owes_more',
    patientId: null,
    name: null,
    text,
    fullText: text,
    actionLabel: 'Ver',
    actionAriaLabel: 'Ver en Finanzas a los pacientes de hoy que deben',
    link: { route: FINANCES_ROUTE, queryParams: null },
  };
}

/**
 * Filas de "Para resolver hoy": primero los que se fueron sin diagnóstico
 * (nunca se cortan), después los que deben (los ya atendidos y luego los que
 * vienen), cada grupo por hora. Máximo 5: si sobran deudores, la última fila
 * los resume. Vacía = `RESOLVE_EMPTY_TEXT`.
 */
export function buildResolveList(input: DayPatientsInput): ResolveRow[] {
  const day = dayAppointments(input.appointments, input.date, input.now);
  const facts = patientFacts(input);
  const undiagnosed = firstPerPatient(
    day.filter((a) => a.state === 'attended' && facts.lacksDiagnosis(a.item.patientId)),
  ).map((entry) => diagnosisRow(entry));
  const owing = firstPerPatient(
    day.filter((a) => a.state !== 'no_show' && facts.owedBy(a.item.patientId) > 0),
  );
  const debtors = [
    ...owing.filter((entry) => !isUpcoming(entry.visit)),
    ...owing.filter((entry) => isUpcoming(entry.visit)),
  ];
  const room = Math.max(RESOLVE_MAX_ROWS - undiagnosed.length, 1);
  if (debtors.length <= room) {
    return [...undiagnosed, ...debtors.map((entry) => debtRow(entry, facts))];
  }
  const shown = debtors.slice(0, room - 1).map((entry) => debtRow(entry, facts));
  const summary = debtSummaryRow(debtors.slice(room - 1), facts, shown.length === 0);
  return [...undiagnosed, ...shown, summary];
}

/** La fila fija del final: cuánto se debe en la clínica entera, no solo hoy. */
export interface Receivable {
  readonly total: number;
  readonly debtors: number;
  /** "Por cobrar · 14 pacientes". */
  readonly label: string;
  /** "Bs. 25,540.00". */
  readonly amount: string;
  readonly link: DayLink;
}

/** null si los saldos no cargaron: la fila dice "Por cobrar —". */
export function buildReceivable(
  balances: readonly DayBalance[] | null | undefined,
): Receivable | null {
  if (!balances) {
    return null;
  }
  const owing = balances.filter((entry) => entry.balance > 0);
  let total = 0;
  for (const entry of owing) {
    total += entry.balance;
  }
  const people = owing.length === 1 ? 'paciente' : 'pacientes';
  return {
    total,
    debtors: owing.length,
    label: `Por cobrar · ${owing.length} ${people}`,
    amount: panelMoney(total),
    link: { route: FINANCES_ROUTE, queryParams: null },
  };
}

// ─── La semana ──────────────────────────────────────────────────────────────

export interface WeekDay {
  readonly date: string;
  readonly isToday: boolean;
  /** Citas del día; la de hoy es la misma cifra del titular y de la franja. */
  readonly count: number;
  /** La cifra escrita: "5", "0", o "—" si ese día no atiende y no tiene citas. */
  readonly countLabel: string;
  /** Alto de la barra, de 0 a 1 (la escala nunca baja de 4 citas). */
  readonly ratio: number;
  /** Si atiende ese día; null si no se sabe (el horario no cargó o no hay ninguno). */
  readonly attends: boolean | null;
  /** No atiende y no tiene citas: raya y día en gris más claro. */
  readonly dayOff: boolean;
  /** "Hoy", "Jue 24". */
  readonly label: string;
  /** "Hoy, miércoles 23: 5 citas", "Sábado 26: sin citas", "Domingo 27: no atiendes". */
  readonly ariaLabel: string;
  /** La agenda de ese día. */
  readonly link: DayLink;
}

export interface Week {
  readonly days: readonly WeekDay[];
  readonly total: number;
  /** Ninguna cita en los 7 días: "No tienes citas en los próximos 7 días." */
  readonly empty: boolean;
}

/** Nombre de la lista de la semana para el lector de pantalla. */
export const WEEK_ARIA_LABEL = 'Citas de tus próximos 7 días';

function attendsOn(schedule: readonly DoctorScheduleBlock[] | null, date: string): boolean | null {
  if (schedule === null || schedule.length === 0) {
    return null;
  }
  return scheduleRangesOf(schedule, date).length > 0;
}

function weekDay(input: DaySummaryInput, offset: number, counts: readonly number[]): WeekDay {
  const date = addClinicDays(input.date, offset);
  const count = counts[offset];
  const attends = attendsOn(input.schedule, date);
  const dayOff = attends === false && count === 0;
  const isToday = offset === 0;
  const named = `${weekdayLabel(date)} ${dayOfMonth(date)}`;
  const spokenDay = isToday ? `Hoy, ${dayName(date)}` : named;
  const spokenCount = dayOff ? 'no atiendes' : appointmentCountText(count);
  return {
    date,
    isToday,
    count,
    countLabel: dayOff ? '—' : String(count),
    ratio: count / Math.max(WEEK_MIN_SCALE, ...counts),
    attends,
    dayOff,
    label: isToday ? 'Hoy' : `${weekdayLabel(date).slice(0, 3)} ${dayOfMonth(date)}`,
    ariaLabel: `${spokenDay}: ${spokenCount}`,
    link: agendaDayLink(date),
  };
}

/** Los 7 días desde hoy, con las mismas citas que cuenta la franja. */
export function buildWeek(input: DaySummaryInput): Week {
  const counts = Array.from(
    { length: WEEK_DAYS },
    (_, offset) =>
      dayAppointments(input.appointments, addClinicDays(input.date, offset), input.now).length,
  );
  let total = 0;
  for (const count of counts) {
    total += count;
  }
  return {
    days: counts.map((_, offset) => weekDay(input, offset, counts)),
    total,
    empty: total === 0,
  };
}

// ─── Bloque elegido por defecto ─────────────────────────────────────────────

/**
 * El bloque que queda elegido al entrar: la cita en curso; si no hay, la que
 * sigue; con la jornada terminada, la primera con algo pendiente (sin
 * diagnóstico, después con saldo) y, si no hay, la última. Sin citas, null.
 */
export function defaultSelectedId(input: DayPatientsInput): string | null {
  const day = dayAppointments(input.appointments, input.date, input.now);
  const active = currentOf(day) ?? day.find((a) => a.state === 'next');
  if (active) {
    return active.id;
  }
  const facts = patientFacts(input);
  const pending =
    day.find((a) => a.state === 'attended' && facts.lacksDiagnosis(a.item.patientId)) ??
    day.find((a) => a.state !== 'no_show' && facts.owedBy(a.item.patientId) > 0);
  return (pending ?? day.at(-1))?.id ?? null;
}
