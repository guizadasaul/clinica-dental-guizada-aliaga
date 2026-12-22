import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../appointments/models/appointment.model';
import { appointmentPatientLabel } from '../../appointments/models/appointment-patient-label';
import {
  clinicSlotIso,
  minutesToHhmm,
  toMinutes,
  weekdayOf,
} from '../../appointments/models/clinic-schedule.util';

/**
 * Reglas del Inicio del doctor ("El día del sillón"): la franja horaria de hoy.
 * Funciones puras, sin Angular. Las horas son siempre las de Bolivia (UTC-4
 * fijo, sin horario de verano), sin mirar la zona del navegador.
 */

/** Ancho de una columna de la franja, en minutos. */
export const SLOT_MINUTES = 30;
/** Un hueco se dibuja como "Libre" desde este largo. */
const MIN_FREE_MINUTES = 15;
/** Citas que caben apiladas en una celda; con más, van dos y el contador del resto. */
const MAX_STACK = 3;
/**
 * Un bloque del horario de menos de 6 medias horas conserva el ancho de un
 * sexto por columna y queda a la izquierda. No vale para las filas que salen
 * de partir un bloque largo: esas usan el ancho de su parte más ancha.
 */
const MIN_GRID_COLUMNS = 6;
/** Largo mínimo del rango de respaldo, cuando el horario no se pudo cargar. */
const FALLBACK_MINUTES = 240;
/** Desde esta cantidad de filas a escala, cada una es más baja. */
const COMPACT_FROM_ROWS = 3;
/** Medias horas por fila: nunca menos de 6 ni más de 10. */
const MIN_PER_ROW = 6;
const DEFAULT_MAX_PER_ROW = 10;
/** Lo que pide cada media hora: 44 px de bloque más 2 px de separación. */
const SLOT_WIDTH_PX = 46;
const SLOT_GAP_PX = 2;
const HOUR_MINUTES = 60;
const DAY_MINUTES = 1440;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
const AGENDA_ROUTE = '/dashboard/agenda';
const DEFAULT_TREATMENT = 'Consulta odontológica';
const OFF_SCHEDULE_LABEL = 'Fuera de tu horario';
const BLOCKED_LABEL = 'Horario bloqueado';

/** Las citas que se ven en el Inicio: ni canceladas ni retenidas en espera de pago. */
export const DAY_STATUSES: ReadonlySet<string> = new Set(['confirmed', 'attended', 'no_show']);

// ─── Fechas y textos comunes ────────────────────────────────────────────────

export type Instant = Date | number;

/** Tramo del día en minutos desde la medianoche de Bolivia (fin exclusivo). */
export interface DayRange {
  readonly start: number;
  readonly end: number;
}

/** Destino de un enlace del Inicio: `[routerLink]="route" [queryParams]="queryParams"`. */
export interface DayLink {
  readonly route: string;
  readonly queryParams: Readonly<Record<string, string>> | null;
}

export function toMs(instant: Instant): number {
  return typeof instant === 'number' ? instant : instant.getTime();
}

/** Medianoche de Bolivia del día "YYYY-MM-DD", en milisegundos. */
export function clinicDayStartMs(date: string): number {
  return Date.parse(clinicSlotIso(date, 0));
}

/** Minutos (con fracción) desde la medianoche de Bolivia del día `date`. */
export function clinicMinuteOf(instant: Instant, date: string): number {
  return (toMs(instant) - clinicDayStartMs(date)) / MINUTE_MS;
}

/** Suma días de calendario a un "YYYY-MM-DD". */
export function addClinicDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** Minutos desde la medianoche → "HH:mm" (24 horas). */
export function clinicTime(minutes: number): string {
  return minutesToHhmm(Math.floor(minutes) % DAY_MINUTES);
}

/** "15 min", "1 h", "1 h 30 min". */
export function durationText(minutes: number): string {
  const hours = Math.floor(minutes / HOUR_MINUTES);
  const rest = minutes % HOUR_MINUTES;
  if (hours === 0) {
    return `${rest} min`;
  }
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

const MONEY = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Dinero como en el panel del doctor (igual que `number: '1.2-2'`): "Bs. 7,000.00". */
export function panelMoney(value: number): string {
  return `Bs. ${MONEY.format(value)}`;
}

/** "sin citas", "1 cita", "5 citas". */
export function appointmentCountText(count: number): string {
  if (count === 0) {
    return 'sin citas';
  }
  return count === 1 ? '1 cita' : `${count} citas`;
}

/** La agenda abierta en un día: /dashboard/agenda?dia=AAAA-MM-DD. */
export function agendaDayLink(date: string): DayLink {
  return { route: AGENDA_ROUTE, queryParams: { dia: date } };
}

/** La agenda con el formulario de agendar abierto en una hora: ?dia=AAAA-MM-DD&hora=HH:MM. */
export function agendaBookLink(date: string, time: string): DayLink {
  return { route: AGENDA_ROUTE, queryParams: { dia: date, hora: time } };
}

function joinList(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts.join('');
  }
  const last = parts.at(-1) ?? '';
  return `${parts.slice(0, -1).join(', ')} y ${last}`;
}

/** "de 08:30 a 12:30 y de 15:00 a 18:00". */
export function scheduleRangesText(ranges: readonly DayRange[]): string {
  return joinList(ranges.map((r) => `de ${clinicTime(r.start)} a ${clinicTime(r.end)}`));
}

/**
 * Tramos de atención del día `date`, en hora real y ordenados; los que se
 * tocan o se pisan quedan unidos.
 */
export function scheduleRangesOf(
  schedule: readonly DoctorScheduleBlock[],
  date: string,
): DayRange[] {
  const weekday = weekdayOf(date);
  const ranges = schedule
    .filter((block) => block.weekday === weekday)
    .map((block) => ({
      start: toMinutes(block.start),
      end: Math.min(toMinutes(block.end), DAY_MINUTES),
    }))
    .filter((range) => range.start < range.end);
  ranges.sort((a, b) => a.start - b.start);
  const merged: DayRange[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range.start <= last.end) {
      merged[merged.length - 1] = { start: last.start, end: Math.max(last.end, range.end) };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

// ─── Citas del día y su estado por reloj ────────────────────────────────────

/**
 * No hay registro de llegada: "attended" es la cita que ya terminó y no se
 * marcó "No asistió"; "next", la primera que aún no empieza.
 */
export type DayClockState = 'attended' | 'now' | 'next' | 'later' | 'no_show';

export const CLOCK_STATE_LABELS: Readonly<Record<DayClockState, string>> = {
  attended: 'Atendida',
  now: 'Ahora',
  next: 'Sigue',
  later: 'Después',
  no_show: 'No asistió',
};

interface TimedAppointment {
  readonly item: AppointmentAgendaItem;
  readonly id: string;
  readonly startMs: number;
  readonly endMs: number;
  /** Minutos desde la medianoche de Bolivia del día. */
  readonly startMin: number;
  readonly endMin: number;
}

/** Una cita del día con sus horas ya resueltas y su estado por reloj. */
export interface DayAppointment extends TimedAppointment {
  readonly state: DayClockState;
}

function timedOf(item: AppointmentAgendaItem, dayStart: number): TimedAppointment {
  const startMs = Date.parse(item.appointmentDatetime);
  const startMin = Math.round((startMs - dayStart) / MINUTE_MS);
  const minutes = Math.max(item.durationMinutes, 0);
  return {
    item,
    id: item.id,
    startMs,
    endMs: startMs + minutes * MINUTE_MS,
    startMin,
    endMin: startMin + minutes,
  };
}

function byStart(a: TimedAppointment, b: TimedAppointment): number {
  return a.startMs - b.startMs || a.id.localeCompare(b.id);
}

function clockState(t: TimedAppointment, nowMs: number, nextId: string | undefined): DayClockState {
  if (t.item.status === 'no_show') {
    return 'no_show';
  }
  if (t.endMs <= nowMs) {
    return 'attended';
  }
  if (t.startMs <= nowMs) {
    return 'now';
  }
  return t.id === nextId ? 'next' : 'later';
}

/**
 * Las citas del día `date` (hora de Bolivia) que se muestran en el Inicio,
 * por hora de inicio y con su estado por reloj. Acepta la respuesta entera de
 * la agenda: descarta otros días y los estados que no van (canceladas, etc.).
 */
export function dayAppointments(
  appointments: readonly AppointmentAgendaItem[],
  date: string,
  now: Instant,
): DayAppointment[] {
  const dayStart = clinicDayStartMs(date);
  const nowMs = toMs(now);
  const timed = appointments
    .filter((item) => DAY_STATUSES.has(item.status))
    .map((item) => timedOf(item, dayStart))
    .filter((t) => t.startMin >= 0 && t.startMin < DAY_MINUTES);
  timed.sort(byStart);
  const nextId = timed.find((t) => t.startMs > nowMs && t.item.status !== 'no_show')?.id;
  return timed.map((t) => ({ ...t, state: clockState(t, nowMs, nextId) }));
}

// ─── Nombre, iniciales y lo que se sabe del paciente ────────────────────────

interface PersonName {
  readonly first: string;
  readonly last: string;
}

function personOf(item: AppointmentAgendaItem): PersonName | null {
  if (item.patientFirstName) {
    return { first: item.patientFirstName, last: item.patientLastNamePaternal ?? '' };
  }
  if (item.guestFirstName) {
    return { first: item.guestFirstName, last: item.guestLastNamePaternal ?? '' };
  }
  return null;
}

function initialOf(text: string): string {
  const code = text.trim().codePointAt(0);
  return code === undefined ? '' : String.fromCodePoint(code).toLocaleUpperCase('es');
}

/** La cita trae un nombre (del paciente o del invitado); si no, es "Paciente sin datos". */
export function hasPatientName(item: AppointmentAgendaItem): boolean {
  return personOf(item) !== null;
}

/** Primera letra del nombre y del apellido paterno (o del invitado); sin datos, cadena vacía. */
export function appointmentInitials(item: AppointmentAgendaItem): string {
  const person = personOf(item);
  return person ? `${initialOf(person.first)}${initialOf(person.last)}` : '';
}

/** Primer nombre ("Luis" de "Luis Fernando"); sin datos, cadena vacía. */
export function appointmentFirstName(item: AppointmentAgendaItem): string {
  return personOf(item)?.first.trim().split(/\s+/)[0] ?? '';
}

/** Saldo de un paciente: lo mínimo de `PatientBalance` (GET /finances/patients). */
export interface DayBalance {
  readonly patientId: string;
  readonly balance: number;
}

/** Lo mínimo de `PatientBrief` (GET /patients/briefs): 0 diagnósticos = "Sin diagnóstico". */
export interface DayPatientBrief {
  readonly patientId: string;
  readonly dentalExamsCount: number;
}

/** Datos que cargan aparte de la agenda; null o ausente = no cargaron (no se afirma nada). */
export interface DayPatientData {
  readonly balances?: readonly DayBalance[] | null;
  readonly briefs?: readonly DayPatientBrief[] | null;
}

export interface PatientFacts {
  /** Lo que debe la ficha; 0 si está al día, es un invitado o los saldos no cargaron. */
  readonly owedBy: (patientId: string | null) => number;
  /** La ficha existe y no tiene ningún diagnóstico; false si no se sabe. */
  readonly lacksDiagnosis: (patientId: string | null) => boolean;
}

function lookup(map: ReadonlyMap<string, number>, patientId: string | null): number | undefined {
  return patientId === null ? undefined : map.get(patientId);
}

export function patientFacts(data: DayPatientData): PatientFacts {
  const balances = new Map<string, number>();
  for (const entry of data.balances ?? []) {
    balances.set(entry.patientId, entry.balance);
  }
  const exams = new Map<string, number>();
  for (const brief of data.briefs ?? []) {
    exams.set(brief.patientId, brief.dentalExamsCount);
  }
  return {
    owedBy: (patientId) => Math.max(lookup(balances, patientId) ?? 0, 0),
    lacksDiagnosis: (patientId) => lookup(exams, patientId) === 0,
  };
}

// ─── La cita lista para dibujar ─────────────────────────────────────────────

export type DayMarkKind =
  'no_show' | 'now' | 'next' | 'no_diagnosis' | 'attended' | 'no_record' | 'owes';

/** La única marca del bloque. */
export interface DayMark {
  readonly kind: DayMarkKind;
  /** Texto del bloque ancho: "Debe Bs. 7,000.00". */
  readonly label: string;
  /** Versión corta, si el monto no cabe: "Debe". */
  readonly short: string;
  /** Cómo se dice en el aria-label, sin el punto final: "Atendida, sin diagnóstico". */
  readonly spoken: string;
}

function markOf(kind: DayMarkKind, label: string, spoken = label, short = label): DayMark {
  return { kind, label, short, spoken };
}

const NO_SHOW_MARK = markOf('no_show', CLOCK_STATE_LABELS.no_show);
const NOW_MARK = markOf('now', CLOCK_STATE_LABELS.now);
const NEXT_MARK = markOf('next', CLOCK_STATE_LABELS.next);
const ATTENDED_MARK = markOf('attended', CLOCK_STATE_LABELS.attended);

function attendedMark(a: DayAppointment, facts: PatientFacts): DayMark {
  if (a.item.patientId === null) {
    return markOf('no_record', 'Sin ficha', 'Atendida, sin ficha');
  }
  if (facts.lacksDiagnosis(a.item.patientId)) {
    return markOf('no_diagnosis', 'Sin diagnóstico', 'Atendida, sin diagnóstico');
  }
  return ATTENDED_MARK;
}

function laterMark(a: DayAppointment, facts: PatientFacts): DayMark | null {
  if (a.item.patientId === null) {
    return markOf('no_record', 'Sin ficha');
  }
  const owed = facts.owedBy(a.item.patientId);
  if (owed <= 0) {
    return null;
  }
  const label = `Debe ${panelMoney(owed)}`;
  return markOf('owes', label, label, 'Debe');
}

/**
 * Una sola marca, por prioridad: No asistió; Ahora; Sigue; ya atendida: "Sin
 * ficha" (invitado), "Sin diagnóstico" o "Atendida"; por venir: "Sin ficha",
 * "Debe Bs. …" o ninguna.
 */
export function appointmentMark(a: DayAppointment, facts: PatientFacts): DayMark | null {
  switch (a.state) {
    case 'no_show':
      return NO_SHOW_MARK;
    case 'now':
      return NOW_MARK;
    case 'next':
      return NEXT_MARK;
    case 'attended':
      return attendedMark(a, facts);
    default:
      return laterMark(a, facts);
  }
}

/** Una cita con lo necesario para dibujar su bloque (o su ficha) y nombrarlo. */
export interface DayBandAppointment {
  readonly id: string;
  readonly patientId: string | null;
  /** Hora real de inicio y de fin, "HH:mm". */
  readonly time: string;
  readonly endTime: string;
  /** "1 h", "1 h 30 min", "15 min"; null si dura 30 minutos. */
  readonly durationLabel: string | null;
  /** "10:00" o "10:00 · 1 h". */
  readonly timeLabel: string;
  /** Nombre completo, o "Paciente sin datos". */
  readonly name: string;
  /** Primer nombre; cadena vacía sin datos (usar `name`). */
  readonly firstName: string;
  /** Iniciales; cadena vacía sin datos (dibujar un ícono de persona). */
  readonly initials: string;
  readonly state: DayClockState;
  /** "Ahora", "Sigue", "Después", "Atendida", "No asistió": la etiqueta del panel. */
  readonly stateLabel: string;
  readonly mark: DayMark | null;
  /** Va en la fila "Fuera de tu horario". */
  readonly offSchedule: boolean;
  /** "10:00 a 10:30, Luis Fernando Villca, limpieza, profilaxis y flúor. Ahora." */
  readonly ariaLabel: string;
  /** La línea que se anuncia cuando el doctor lo elige: "Elegiste a …, de 10:00 a 10:30. Ahora." */
  readonly announcement: string;
}

function lowerFirst(text: string): string {
  const [first = '', second = ''] = text;
  const acronym = second !== second.toLocaleLowerCase('es');
  return acronym ? text : `${first.toLocaleLowerCase('es')}${text.slice(first.length)}`;
}

function spokenTreatment(item: AppointmentAgendaItem): string {
  const name = item.treatmentName?.trim() ?? '';
  return lowerFirst(name === '' ? DEFAULT_TREATMENT : name);
}

export function toBandAppointment(
  a: DayAppointment,
  facts: PatientFacts,
  offSchedule = false,
): DayBandAppointment {
  const time = clinicTime(a.startMin);
  const endTime = clinicTime(a.endMin);
  const name = appointmentPatientLabel(a.item);
  const minutes = a.item.durationMinutes;
  const durationLabel = minutes === SLOT_MINUTES ? null : durationText(minutes);
  const mark = appointmentMark(a, facts);
  const spoken = [`${time} a ${endTime}, ${name}, ${spokenTreatment(a.item)}.`];
  if (mark) {
    spoken.push(`${mark.spoken}.`);
  }
  if (offSchedule) {
    spoken.push(`${OFF_SCHEDULE_LABEL}.`);
  }
  const stateLabel = CLOCK_STATE_LABELS[a.state];
  return {
    id: a.id,
    patientId: a.item.patientId,
    time,
    endTime,
    durationLabel,
    timeLabel: durationLabel === null ? time : `${time} · ${durationLabel}`,
    name,
    firstName: appointmentFirstName(a.item),
    initials: appointmentInitials(a.item),
    state: a.state,
    stateLabel,
    mark,
    offSchedule,
    ariaLabel: spoken.join(' '),
    announcement: `Elegiste a ${name}, de ${time} a ${endTime}. ${mark?.spoken ?? stateLabel}.`,
  };
}

// ─── La franja ──────────────────────────────────────────────────────────────

/**
 * Cuántas medias horas caben por fila según el ancho de la franja en px:
 * `floor((ancho + 2) / 46)`, entre 6 y 10. Sin medida (no hay ResizeObserver), 10.
 */
export function bandMaxPerRow(widthPx: number | null | undefined): number {
  if (!widthPx || !Number.isFinite(widthPx)) {
    return DEFAULT_MAX_PER_ROW;
  }
  const fits = Math.floor((widthPx + SLOT_GAP_PX) / SLOT_WIDTH_PX);
  return Math.min(Math.max(fits, MIN_PER_ROW), DEFAULT_MAX_PER_ROW);
}

export interface DayBandInput extends DayPatientData {
  /** El día de la franja, "YYYY-MM-DD" en Bolivia: `clinicToday(new Date(now))`. */
  readonly date: string;
  /** El horario de la semana entera; null si no se pudo cargar (rango de respaldo). */
  readonly schedule: readonly DoctorScheduleBlock[] | null;
  /** La respuesta de la agenda tal cual (7 días, cualquier estado). */
  readonly appointments: readonly AppointmentAgendaItem[];
  /** Horas apartadas por el doctor; null si no cargaron. */
  readonly timeBlocks: readonly TimeBlock[] | null;
  readonly now: Instant;
  /** Medias horas que caben por fila (6 a 10 según el ancho). */
  readonly maxPerRow: number;
  /** El bloque elegido: con más de 3 apiladas queda entre las visibles. */
  readonly selectedId?: string | null;
}

interface CellBase {
  readonly key: string;
  /** Columna inicial, desde 1 (`grid-column-start`). */
  readonly colStart: number;
  /** Ancho en columnas de 30 minutos (`grid-column-end: span n`). */
  readonly colSpan: number;
}

/** Una o más citas que empiezan en la misma media hora (apiladas, la activa arriba). */
export interface DayBandAppointmentsCell extends CellBase {
  readonly kind: 'appointments';
  readonly appointments: readonly DayBandAppointment[];
  /** Citas que no se dibujan (más de 3 apiladas): enlace "+N más" a la agenda del día. */
  readonly moreCount: number;
  readonly moreLabel: string | null;
}

export interface DayBandFreeCell extends CellBase {
  readonly kind: 'free';
  /** Duración real del hueco. */
  readonly minutes: number;
  /** Minuto del día (desde la medianoche de Bolivia) en que termina el hueco. */
  readonly endMin: number;
  /** "Libre · 1 h". */
  readonly label: string;
  readonly from: string;
  readonly to: string;
  /** "Libre, de 11:30 a 12:30". */
  readonly ariaLabel: string;
  /**
   * Abre la agenda para agendar en la primera media hora de este libre que
   * todavía no empezó; null si no queda ninguna entera (ya pasó o es corto).
   */
  readonly book: DayLink | null;
  /** "Agendar una cita a las 11:00"; null sin `book`. */
  readonly bookLabel: string | null;
}

export interface DayBandBlockedCell extends CellBase {
  readonly kind: 'blocked';
  /** El motivo, o "Horario bloqueado". */
  readonly label: string;
  readonly from: string;
  readonly to: string;
  /** "Horario bloqueado, de 10:00 a 11:00". */
  readonly ariaLabel: string;
}

export type DayBandCell = DayBandAppointmentsCell | DayBandFreeCell | DayBandBlockedCell;

/** Fila a escala: un bloque del horario (o una parte, si no cabe en una fila). */
export interface DayBandScheduleRow {
  readonly kind: 'schedule';
  readonly key: string;
  readonly startMin: number;
  readonly endMin: number;
  /** "08:30 a 12:30". */
  readonly rangeLabel: string;
  /** Medias horas de la fila. */
  readonly columns: number;
  /**
   * Columnas de la grilla. En un bloque partido en filas, las de su parte más
   * ancha, iguales en cada fila del bloque para que las medias horas se
   * alineen (4 + 4 → 4; 7, 7 y 6 → 7). Un bloque de menos de 6 medias horas
   * usa 6.
   */
  readonly gridColumns: number;
  /** La hora en que empieza cada columna. */
  readonly hours: readonly string[];
  /** Por columna; las columnas sin celda quedan vacías. */
  readonly cells: readonly DayBandCell[];
  /** "Pausa · 12:30 a 15:00": la línea que va antes de esta fila; null si no hay. */
  readonly pauseBefore: string | null;
  /** Sigue al mismo bloque del horario que la fila anterior (sin línea de pausa). */
  readonly continuation: boolean;
  /** Cuántos bloques apila la celda más alta (el enlace "+N más" cuenta como uno). */
  readonly stack: number;
}

/** Fila sin escala con las citas que empiezan fuera de cada bloque del horario. */
export interface DayBandOffRow {
  readonly kind: 'off';
  readonly key: string;
  /** "Fuera de tu horario". */
  readonly label: string;
  readonly appointments: readonly DayBandAppointment[];
  readonly pauseBefore: string | null;
}

export type DayBandRow = DayBandScheduleRow | DayBandOffRow;

/** La marca de la hora actual: solo hoy y dentro de una fila a escala. */
export interface DayBandMarker {
  readonly rowIndex: number;
  readonly rowKey: string;
  /** Posición dentro del rango de la fila, de 0 a 1. */
  readonly fraction: number;
  /** Posición dentro de la grilla de `gridColumns` columnas (para el `left`), de 0 a 1. */
  readonly gridFraction: number;
  /** "10:10". */
  readonly label: string;
}

export interface DayBand {
  readonly date: string;
  readonly rows: readonly DayBandRow[];
  readonly marker: DayBandMarker | null;
  /** Citas de la franja: la misma cifra del titular y de la barra de hoy. */
  readonly count: number;
  /** "Tu jornada de hoy, de 08:30 a 12:30: 5 citas". */
  readonly ariaLabel: string;
  /** Los bloques que se dibujan, en orden de tabulación. */
  readonly appointmentIds: readonly string[];
  /** La agenda de este día: destino de "+N más". */
  readonly agendaLink: DayLink;
  /**
   * Algún libre lleva "Agendar una cita": le queda al menos una media hora
   * entera que no empezó. Con el horario de hoy bloqueado o ya pasado, no.
   */
  readonly bookable: boolean;
  /** Tres filas a escala o más: en escritorio cada una baja de 148 a 112 px. */
  readonly compact: boolean;
}

/** Un bloque del horario llevado a la media hora, con sus tramos reales de atención. */
interface Segment extends DayRange {
  readonly open: readonly DayRange[];
}

interface BlockedRange extends DayRange {
  readonly id: string;
  readonly label: string;
  readonly ariaLabel: string;
}

interface ColumnGroup {
  readonly col: number;
  readonly span: number;
  readonly members: readonly DayAppointment[];
}

interface ColumnRun {
  col: number;
  span: number;
}

interface BandContext {
  readonly facts: PatientFacts;
  readonly maxPerRow: number;
  readonly selectedId: string | null;
  /** Lo ocupado de verdad (citas y horas bloqueadas), por hora de inicio. */
  readonly busy: readonly DayRange[];
  readonly blocked: readonly BlockedRange[];
}

function floorTo(minutes: number, step: number): number {
  return Math.floor(minutes / step) * step;
}

function ceilTo(minutes: number, step: number): number {
  return Math.ceil(minutes / step) * step;
}

/** Inicio a la media hora anterior y fin a la siguiente; los que se tocan se unen. */
function toSegments(ranges: readonly DayRange[]): Segment[] {
  const segments: Segment[] = [];
  for (const range of ranges) {
    const start = floorTo(range.start, SLOT_MINUTES);
    const end = Math.min(ceilTo(range.end, SLOT_MINUTES), DAY_MINUTES);
    const last = segments.at(-1);
    if (last && start <= last.end) {
      segments[segments.length - 1] = {
        start: last.start,
        end: Math.max(last.end, end),
        open: [...last.open, range],
      };
    } else {
      segments.push({ start, end, open: [range] });
    }
  }
  return segments;
}

/**
 * El horario no cargó: de la hora en punto anterior a la primera cita a la
 * posterior a la última, mínimo 4 horas. Solo se llama "Libre" a lo que queda
 * entre dos citas, porque no se sabe cuándo atiende.
 */
function fallbackSegments(day: readonly DayAppointment[]): Segment[] {
  if (day.length === 0) {
    return [];
  }
  const first = day[0].startMin;
  const last = Math.min(Math.max(...day.map((a) => a.endMin)), DAY_MINUTES);
  const from = floorTo(first, HOUR_MINUTES);
  const end = Math.min(Math.max(ceilTo(last, HOUR_MINUTES), from + FALLBACK_MINUTES), DAY_MINUTES);
  const start = Math.max(Math.min(from, end - FALLBACK_MINUTES), 0);
  return [{ start, end, open: [{ start: first, end: last }] }];
}

function blockedRanges(timeBlocks: readonly TimeBlock[], date: string): BlockedRange[] {
  const dayStart = clinicDayStartMs(date);
  const minuteOf = (iso: string): number => Math.round((Date.parse(iso) - dayStart) / MINUTE_MS);
  const ranges = timeBlocks
    .map((block) => ({
      id: block.id,
      reason: block.reason?.trim() ?? '',
      start: Math.max(minuteOf(block.startsAt), 0),
      end: Math.min(minuteOf(block.endsAt), DAY_MINUTES),
    }))
    .filter((range) => range.start < range.end);
  ranges.sort((a, b) => a.start - b.start);
  return ranges.map((range) => {
    const hours = `de ${clinicTime(range.start)} a ${clinicTime(range.end)}`;
    const spoken = range.reason === '' ? BLOCKED_LABEL : `${BLOCKED_LABEL}: ${range.reason}`;
    return {
      id: range.id,
      start: range.start,
      end: range.end,
      label: range.reason === '' ? BLOCKED_LABEL : range.reason,
      ariaLabel: `${spoken}, ${hours}`,
    };
  });
}

/** Cada cita se ancla a la media hora en que empieza; el ancho no pisa al ancla siguiente. */
function groupByColumn(inside: readonly DayAppointment[], segment: Segment): ColumnGroup[] {
  const columns = (segment.end - segment.start) / SLOT_MINUTES;
  const byColumn = new Map<number, DayAppointment[]>();
  for (const a of inside) {
    const col = Math.floor((a.startMin - segment.start) / SLOT_MINUTES);
    byColumn.set(col, [...(byColumn.get(col) ?? []), a]);
  }
  const anchors = [...byColumn.keys()];
  anchors.sort((a, b) => a - b);
  return anchors.map((col, i) => {
    const members = byColumn.get(col) ?? [];
    const wanted = Math.max(
      ...members.map((a) => Math.round(a.item.durationMinutes / SLOT_MINUTES)),
      1,
    );
    const room = (anchors[i + 1] ?? columns) - col;
    return { col, span: Math.min(wanted, room), members };
  });
}

interface CutSpec {
  readonly from: number;
  readonly columns: number;
  readonly rowsLeft: number;
  readonly maxPerRow: number;
  readonly perRow: number;
}

function cutsThrough(cut: number, groups: readonly ColumnGroup[]): boolean {
  return groups.some((group) => group.col < cut && cut < group.col + group.span);
}

/** El corte ideal, o media hora después o antes si el ideal partiría una cita. */
function pickCut(spec: CutSpec, groups: readonly ColumnGroup[]): number {
  const lowest = Math.max(spec.from + 1, spec.columns - spec.rowsLeft * spec.maxPerRow);
  const highest = Math.min(spec.from + spec.maxPerRow, spec.columns - spec.rowsLeft);
  const ideal = Math.min(Math.max(spec.from + spec.perRow, lowest), highest);
  const options = [ideal, ideal + 1, ideal - 1];
  const clean = options.find((cut) => cut >= lowest && cut <= highest && !cutsThrough(cut, groups));
  return clean ?? ideal;
}

/** Filas iguales: filas = techo de N / máximo; por fila = techo de N / filas. */
function rowBounds(columns: number, maxPerRow: number, groups: readonly ColumnGroup[]): number[] {
  const rows = Math.ceil(columns / maxPerRow);
  const perRow = Math.ceil(columns / rows);
  const bounds = [0];
  for (let rowsLeft = rows - 1; rowsLeft > 0; rowsLeft--) {
    const from = bounds.at(-1) ?? 0;
    bounds.push(pickCut({ from, columns, rowsLeft, maxPerRow, perRow }, groups));
  }
  bounds.push(columns);
  return bounds;
}

/** Qué apilada entra primero entre las visibles cuando no caben (menor = antes). */
const STACK_RANK: Readonly<Record<DayClockState, number>> = {
  now: 0,
  next: 1,
  later: 2,
  attended: 3,
  no_show: 4,
};

function byStackRank(a: DayAppointment, b: DayAppointment): number {
  return STACK_RANK[a.state] - STACK_RANK[b.state] || byStart(a, b);
}

/**
 * Por hora de inicio, con la "No asistió" abajo. Con más de 3 se ven dos y el
 * resto va en un contador: entran por prioridad (Ahora, Sigue, Después,
 * Atendida, No asistió; a igual estado, la que empieza antes) y la elegida
 * entra siempre, pero se dibujan en el mismo orden de inicio.
 */
function stackOf(
  members: readonly DayAppointment[],
  selectedId: string | null,
): { shown: DayAppointment[]; more: number } {
  const ordered = [
    ...members.filter((a) => a.state !== 'no_show'),
    ...members.filter((a) => a.state === 'no_show'),
  ];
  if (ordered.length <= MAX_STACK) {
    return { shown: ordered, more: 0 };
  }
  const ranked = [...ordered];
  ranked.sort(byStackRank);
  const keep = ranked.slice(0, MAX_STACK - 1);
  const selected = ordered.find((a) => a.id === selectedId);
  if (selected && !keep.includes(selected)) {
    keep[keep.length - 1] = selected;
  }
  const shown = ordered.filter((a) => keep.includes(a));
  return { shown, more: ordered.length - shown.length };
}

/** Toma las columnas libres de la fila que toca el tramo, en corridas seguidas. */
function claimColumns(taken: boolean[], rowStart: number, range: DayRange): ColumnRun[] {
  const runs: ColumnRun[] = [];
  for (let col = 0; col < taken.length; col++) {
    const from = rowStart + col * SLOT_MINUTES;
    if (taken[col] || from >= range.end || from + SLOT_MINUTES <= range.start) {
      continue;
    }
    taken[col] = true;
    const last = runs.at(-1);
    if (last && last.col + last.span === col) {
      last.span += 1;
    } else {
      runs.push({ col, span: 1 });
    }
  }
  return runs;
}

/** Lo que queda de un tramo al quitarle lo ocupado (`busy` viene por hora de inicio). */
function subtractBusy(range: DayRange, busy: readonly DayRange[]): DayRange[] {
  const free: DayRange[] = [];
  let cursor = range.start;
  for (const slot of busy) {
    if (slot.end <= cursor || slot.start >= range.end) {
      continue;
    }
    if (slot.start > cursor) {
      free.push({ start: cursor, end: slot.start });
    }
    cursor = slot.end;
  }
  if (cursor < range.end) {
    free.push({ start: cursor, end: range.end });
  }
  return free;
}

/**
 * Lo que queda de los tramos de atención del día `date` al quitarles las
 * horas bloqueadas de ese día. Vacío si el horario de hoy quedó bloqueado.
 */
export function openRangesOf(
  ranges: readonly DayRange[],
  timeBlocks: readonly TimeBlock[],
  date: string,
): DayRange[] {
  const blocked = blockedRanges(timeBlocks, date);
  return ranges.flatMap((range) => subtractBusy(range, blocked));
}

interface RowSpec {
  readonly segment: Segment;
  readonly fromCol: number;
  readonly toCol: number;
  /** Las mismas para cada fila del bloque: ver `DayBandScheduleRow.gridColumns`. */
  readonly gridColumns: number;
  readonly groups: readonly ColumnGroup[];
  readonly key: string;
  readonly pauseBefore: string | null;
  readonly continuation: boolean;
}

function appointmentCells(
  spec: RowSpec,
  taken: boolean[],
  ctx: BandContext,
): DayBandAppointmentsCell[] {
  const inRow = spec.groups.filter((group) => group.col >= spec.fromCol && group.col < spec.toCol);
  return inRow.map((group) => {
    const col = group.col - spec.fromCol;
    // La cita que cruza el fin de su fila se dibuja hasta el borde, sin tramo de continuación.
    const span = Math.min(group.span, spec.toCol - group.col);
    taken.fill(true, col, col + span);
    const stack = stackOf(group.members, ctx.selectedId);
    return {
      kind: 'appointments',
      key: `a-${group.members[0].id}`,
      colStart: col + 1,
      colSpan: span,
      appointments: stack.shown.map((a) => toBandAppointment(a, ctx.facts)),
      moreCount: stack.more,
      moreLabel: stack.more > 0 ? `+${stack.more} más` : null,
    };
  });
}

function blockedCells(
  row: DayRange,
  taken: boolean[],
  blocked: readonly BlockedRange[],
): DayBandBlockedCell[] {
  const cells: DayBandBlockedCell[] = [];
  for (const block of blocked) {
    for (const run of claimColumns(taken, row.start, block)) {
      cells.push({
        kind: 'blocked',
        key: `b-${block.id}-${run.col}`,
        colStart: run.col + 1,
        colSpan: run.span,
        label: block.label,
        from: clinicTime(block.start),
        to: clinicTime(block.end),
        ariaLabel: block.ariaLabel,
      });
    }
  }
  return cells;
}

/** Huecos reales de 15 minutos o más dentro de la atención de la fila. */
function freeGaps(row: DayRange, open: readonly DayRange[], busy: readonly DayRange[]): DayRange[] {
  return open
    .map((range) => ({
      start: Math.max(range.start, row.start),
      end: Math.min(range.end, row.end),
    }))
    .filter((range) => range.start < range.end)
    .flatMap((range) => subtractBusy(range, busy))
    .filter((gap) => gap.end - gap.start >= MIN_FREE_MINUTES);
}

function freeCells(row: DayRange, taken: boolean[], gaps: readonly DayRange[]): DayBandFreeCell[] {
  const cells: DayBandFreeCell[] = [];
  for (const gap of gaps) {
    const from = clinicTime(gap.start);
    const to = clinicTime(gap.end);
    for (const run of claimColumns(taken, row.start, gap)) {
      cells.push({
        kind: 'free',
        key: `f-${gap.start}-${run.col}`,
        colStart: run.col + 1,
        colSpan: run.span,
        minutes: gap.end - gap.start,
        endMin: gap.end,
        label: `Libre · ${durationText(gap.end - gap.start)}`,
        from,
        to,
        ariaLabel: `Libre, de ${from} a ${to}`,
        book: null,
        bookLabel: null,
      });
    }
  }
  return cells;
}

function cellDepth(cell: DayBandCell): number {
  if (cell.kind !== 'appointments') {
    return 1;
  }
  return cell.appointments.length + (cell.moreCount > 0 ? 1 : 0);
}

function buildRow(spec: RowSpec, ctx: BandContext): DayBandScheduleRow {
  const columns = spec.toCol - spec.fromCol;
  const startMin = spec.segment.start + spec.fromCol * SLOT_MINUTES;
  const endMin = startMin + columns * SLOT_MINUTES;
  const row: DayRange = { start: startMin, end: endMin };
  const taken = Array.from({ length: columns }, () => false);
  // El orden importa: primero las citas, después lo bloqueado y al final lo libre.
  const booked = appointmentCells(spec, taken, ctx);
  const blocked = blockedCells(row, taken, ctx.blocked);
  const free = freeCells(row, taken, freeGaps(row, spec.segment.open, ctx.busy));
  const cells: DayBandCell[] = [...booked, ...blocked, ...free];
  cells.sort((a, b) => a.colStart - b.colStart);
  return {
    kind: 'schedule',
    key: spec.key,
    startMin,
    endMin,
    rangeLabel: `${clinicTime(startMin)} a ${clinicTime(endMin)}`,
    columns,
    gridColumns: spec.gridColumns,
    hours: Array.from({ length: columns }, (_, i) => clinicTime(startMin + i * SLOT_MINUTES)),
    cells,
    pauseBefore: spec.pauseBefore,
    continuation: spec.continuation,
    stack: Math.max(1, ...cells.map((cell) => cellDepth(cell))),
  };
}

/** La parte más ancha del bloque; 6 si el bloque entero tiene menos de 6 medias horas. */
function blockGridColumns(columns: number, bounds: readonly number[]): number {
  if (columns < MIN_GRID_COLUMNS) {
    return MIN_GRID_COLUMNS;
  }
  return Math.max(...bounds.slice(1).map((end, part) => end - bounds[part]));
}

function scheduleRows(
  segment: Segment,
  index: number,
  inside: readonly DayAppointment[],
  pauseBefore: string | null,
  ctx: BandContext,
): DayBandScheduleRow[] {
  const groups = groupByColumn(inside, segment);
  const columns = (segment.end - segment.start) / SLOT_MINUTES;
  const bounds = rowBounds(columns, ctx.maxPerRow, groups);
  const gridColumns = blockGridColumns(columns, bounds);
  return bounds.slice(0, -1).map((fromCol, part) =>
    buildRow(
      {
        segment,
        fromCol,
        toCol: bounds[part + 1],
        gridColumns,
        groups,
        key: `s${index}-${part}`,
        pauseBefore: part === 0 ? pauseBefore : null,
        continuation: part > 0,
      },
      ctx,
    ),
  );
}

/** -1 si empieza dentro de un bloque; si no, cuántos bloques terminaron antes de ella. */
function offBucket(a: DayAppointment, segments: readonly Segment[]): number {
  if (segments.some((s) => s.start <= a.startMin && a.startMin < s.end)) {
    return -1;
  }
  return segments.filter((s) => s.end <= a.startMin).length;
}

function pauseLabel(segment: Segment, next: Segment | undefined): string | null {
  const end = segment.open.at(-1)?.end;
  const start = next?.open[0]?.start;
  if (end === undefined || start === undefined) {
    return null;
  }
  return `Pausa · ${clinicTime(end)} a ${clinicTime(start)}`;
}

function layoutRows(
  segments: readonly Segment[],
  day: readonly DayAppointment[],
  ctx: BandContext,
): DayBandRow[] {
  const rows: DayBandRow[] = [];
  let pause: string | null = null;
  for (let i = 0; i <= segments.length; i++) {
    const outside = day.filter((a) => offBucket(a, segments) === i);
    if (outside.length > 0) {
      rows.push({
        kind: 'off',
        key: `off-${i}`,
        label: OFF_SCHEDULE_LABEL,
        appointments: outside.map((a) => toBandAppointment(a, ctx.facts, true)),
        pauseBefore: pause,
      });
      pause = null;
    }
    if (i < segments.length) {
      const segment = segments[i];
      const inside = day.filter((a) => segment.start <= a.startMin && a.startMin < segment.end);
      rows.push(...scheduleRows(segment, i, inside, pause, ctx));
      pause = pauseLabel(segment, segments[i + 1]);
    }
  }
  return rows;
}

function markerOf(rows: readonly DayBandRow[], nowMin: number): DayBandMarker | null {
  const row = rows.find(
    (candidate): candidate is DayBandScheduleRow =>
      candidate.kind === 'schedule' && candidate.startMin <= nowMin && nowMin < candidate.endMin,
  );
  if (!row) {
    return null;
  }
  const minutes = nowMin - row.startMin;
  return {
    rowIndex: rows.indexOf(row),
    rowKey: row.key,
    fraction: minutes / (row.endMin - row.startMin),
    gridFraction: minutes / (row.gridColumns * SLOT_MINUTES),
    label: clinicTime(nowMin),
  };
}

function rowAppointmentIds(row: DayBandRow): string[] {
  if (row.kind === 'off') {
    return row.appointments.map((a) => a.id);
  }
  return row.cells.flatMap((cell) =>
    cell.kind === 'appointments' ? cell.appointments.map((a) => a.id) : [],
  );
}

/**
 * La primera media hora de la agenda (en punto o y media) que entra entera en
 * la parte del libre que dibuja la celda y que todavía no empezó: la agenda
 * solo deja agendar en franjas futuras. null si no queda ninguna.
 */
export function firstBookableSlot(
  row: DayBandScheduleRow,
  cell: DayBandFreeCell,
  nowMin: number,
): number | null {
  const colFrom = row.startMin + (cell.colStart - 1) * SLOT_MINUTES;
  const from = Math.max(cell.endMin - cell.minutes, colFrom);
  const to = Math.min(cell.endMin, colFrom + cell.colSpan * SLOT_MINUTES);
  const earliest = Math.max(from, nowMin + 1);
  const slot = Math.ceil(earliest / SLOT_MINUTES) * SLOT_MINUTES;
  return slot + SLOT_MINUTES <= to ? slot : null;
}

/** Cada libre con su acceso para agendar, según la hora actual. */
function withBooking(rows: readonly DayBandRow[], date: string, nowMin: number): DayBandRow[] {
  return rows.map((row) => {
    if (row.kind !== 'schedule') {
      return row;
    }
    const cells = row.cells.map((cell): DayBandCell => {
      if (cell.kind !== 'free') {
        return cell;
      }
      const slot = nowMin < 0 ? null : firstBookableSlot(row, cell, nowMin);
      if (slot === null) {
        return cell;
      }
      const time = clinicTime(slot);
      return { ...cell, book: agendaBookLink(date, time), bookLabel: `Agendar una cita a las ${time}` };
    });
    return { ...row, cells };
  });
}

function hasBookableFree(rows: readonly DayBandRow[]): boolean {
  return rows.some(
    (row) => row.kind === 'schedule' && row.cells.some((cell) => cell.kind === 'free' && cell.book),
  );
}

function bandAriaLabel(ranges: readonly DayRange[], count: number): string {
  const hours = ranges.length > 0 ? `, ${scheduleRangesText(ranges)}` : '';
  return `Tu jornada de hoy${hours}: ${appointmentCountText(count)}`;
}

function maxPerRowOf(value: number): number {
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : DEFAULT_MAX_PER_ROW;
}

/**
 * La franja de hoy lista para dibujar: una fila por bloque del horario (la
 * pausa es el salto de fila), columnas de 30 minutos, y la fila sin escala
 * "Fuera de tu horario" en su lugar cronológico.
 */
export function buildDayBand(input: DayBandInput): DayBand {
  const day = dayAppointments(input.appointments, input.date, input.now);
  const ranges = input.schedule ? scheduleRangesOf(input.schedule, input.date) : [];
  const segments = input.schedule ? toSegments(ranges) : fallbackSegments(day);
  const blocked = blockedRanges(input.timeBlocks ?? [], input.date);
  const busy: DayRange[] = [...day.map((a) => ({ start: a.startMin, end: a.endMin })), ...blocked];
  busy.sort((a, b) => a.start - b.start);
  const nowMin = clinicMinuteOf(input.now, input.date);
  const rows = withBooking(
    layoutRows(segments, day, {
      facts: patientFacts(input),
      maxPerRow: maxPerRowOf(input.maxPerRow),
      selectedId: input.selectedId ?? null,
      busy,
      blocked,
    }),
    input.date,
    nowMin,
  );
  return {
    date: input.date,
    rows,
    marker: markerOf(rows, nowMin),
    count: day.length,
    ariaLabel: bandAriaLabel(ranges, day.length),
    appointmentIds: rows.flatMap((row) => rowAppointmentIds(row)),
    agendaLink: agendaDayLink(input.date),
    bookable: hasBookableFree(rows),
    compact: rows.filter((row) => row.kind === 'schedule').length >= COMPACT_FROM_ROWS,
  };
}
