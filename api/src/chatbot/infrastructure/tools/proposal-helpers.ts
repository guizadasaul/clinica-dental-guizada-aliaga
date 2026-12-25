import { CLINIC_UTC_OFFSET } from '../../../appointments/domain/ClinicSchedule.js';
import type { PatientsService } from '../../../patients/application/patients.service.js';
import type { PricedTreatment } from '../../../treatments/application/PricedTreatment.js';
import type { TreatmentsService } from '../../../treatments/application/treatments.service.js';
import {
  FIELD,
  KIND_TEXTS,
  longDateTime,
  shortDateTime,
  tr,
} from '../../application/action-texts.js';
import type {
  ChatActionKind,
  ChatActionSummary,
} from '../../domain/ChatAction.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { clinicDate, normalizeText } from './clinic-time.js';
import { panelLinks, withButtons } from './panel-links.js';
import {
  ambiguousPatients,
  loadPatients,
  patientNotFound,
  resolvePatient,
  scopeFor,
} from './patient-lookup.js';
import type { PatientCandidate } from './patient-lookup.js';

/**
 * Piezas comunes de las herramientas que proponen. Una herramienta de
 * propuesta nunca guarda nada del negocio: valida lo que puede, arma la
 * tarjeta y deja la propuesta en ChatActionsService.
 */

/** El dato que se buscaba, o lo que hay que devolverle al modelo en su lugar. */
export type Resolved<T> =
  { ok: true; value: T } | { ok: false; output: unknown };

export const STEP_MINUTES = 5;
const MAX_CANDIDATES = 8;
const MINUTE_MS = 60_000;

export function found<T>(value: T): Resolved<T> {
  return { ok: true, value };
}

export function instead<T>(output: unknown): Resolved<T> {
  return { ok: false, output };
}

export function problem(error: string, note: string) {
  return { error, note };
}

/** El instante de un día y una hora de la clínica; null si la fecha no existe (30 de febrero). */
export function instantOf(date: string, time: string): Date | null {
  const instant = new Date(`${date}T${time}:00${CLINIC_UTC_OFFSET}`);
  return Number.isNaN(instant.getTime()) || clinicDate(instant) !== date
    ? null
    : instant;
}

export function isOnStep(instant: Date): boolean {
  return instant.getTime() % (STEP_MINUTES * MINUTE_MS) === 0;
}

/** El múltiplo de 5 minutos anterior (o el mismo instante, si ya lo es). */
export function floorToStep(instant: Date): Date {
  const step = STEP_MINUTES * MINUTE_MS;
  return new Date(Math.floor(instant.getTime() / step) * step);
}

export function plusMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * MINUTE_MS);
}

function toMinutes(time: string): number {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

/** true si la cita entera cae dentro de un bloque del horario de atención de ese día. */
export function insideWorkingHours(
  schedule: readonly { weekday: number; start: string; end: string }[],
  date: string,
  time: string,
  durationMinutes: number,
): boolean {
  // El día de la semana de una fecha de calendario no depende del huso.
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  const start = toMinutes(time);
  return schedule.some(
    (block) =>
      block.weekday === weekday &&
      toMinutes(block.start) <= start &&
      start + durationMinutes <= toMinutes(block.end),
  );
}

/** El paciente al que se refiere el doctor, o los candidatos, o el botón para registrarlo. */
export async function findPatient(
  patientsService: PatientsService,
  doctorId: string,
  query: string,
  context: ToolContext,
): Promise<Resolved<PatientCandidate>> {
  const scope = scopeFor(context);
  const resolution = resolvePatient(
    await loadPatients(patientsService, doctorId, scope),
    query,
  );
  if (resolution.kind === 'one') return found(resolution.patient);
  if (resolution.kind === 'many') {
    return instead(ambiguousPatients(resolution.candidates, new Date()));
  }
  return instead(
    withButtons(patientNotFound(scope), [
      panelLinks.newPatient(context.locale),
    ]),
  );
}

export interface CatalogTreatment {
  id: string;
  name: string;
  estimatedMinutes: number;
}

/** true si el nombre contiene cada palabra buscada, sin tildes ni mayúsculas. */
export function nameMatches(name: string, query: string): boolean {
  const normalized = normalizeText(name);
  return normalizeText(query)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => normalized.includes(word));
}

/**
 * Los que se llaman así: los que coinciden enteros o, si no hay ninguno, los
 * que contienen cada palabra («caries» → los cuatro grados de caries).
 */
export function namedLike<T>(
  items: readonly T[],
  nameOf: (item: T) => string,
  query: string,
): T[] {
  const wanted = normalizeText(query);
  const matches = items.filter((item) => nameMatches(nameOf(item), query));
  const exact = matches.filter(
    (item) => normalizeText(nameOf(item)) === wanted,
  );
  return exact.length > 0 ? exact : matches;
}

/** Con estas palabras se dice sobre qué pieza va algo: «… de la pieza 48». */
const TOOTH_WORDS: ReadonlySet<string> = new Set([
  'de',
  'del',
  'la',
  'las',
  'el',
  'los',
  'en',
  'y',
  'pieza',
  'piezas',
  'diente',
  'dientes',
  'muela',
  'muelas',
  'numero',
  'nro',
  // Como lo diría en portugués o en inglés.
  'dente',
  'dentes',
  'do',
  'da',
  'e',
  'tooth',
  'teeth',
  'on',
  'of',
  'and',
]);
const WHOLE_NUMBER = /^\d+$/;

function endsNamingTeeth(word: string): boolean {
  return TOOTH_WORDS.has(word) || WHOLE_NUMBER.test(word);
}

/** Un tratamiento dictado con las piezas pegadas al nombre. */
export interface TreatmentWithTeeth {
  name: string;
  teeth: number[];
}

/**
 * «extracción simple de la pieza 48» → la extracción simple, pieza 48. El
 * modelo a veces escribe la pieza en el nombre en vez de mandarla aparte
 * (visto en los evals: la herramienta no encontraba el tratamiento y el
 * asistente le pedía al doctor un nombre que ya había dicho). null si el
 * texto no termina nombrando piezas.
 */
export function splitTeeth(query: string): TreatmentWithTeeth | null {
  const words = normalizeText(query).match(/[a-z0-9]+/g) ?? [];
  let start = words.length;
  while (start > 0 && endsNamingTeeth(words[start - 1])) start -= 1;
  const teeth = words
    .slice(start)
    .filter((word) => WHOLE_NUMBER.test(word))
    .map(Number);
  return start > 0 && teeth.length > 0
    ? { name: words.slice(0, start).join(' '), teeth }
    : null;
}

/**
 * Las piezas del pedido: las que vinieron aparte o, si no vino ninguna, las
 * que se dijeron pegadas al nombre del tratamiento.
 */
export function dictatedTeeth(
  teeth: readonly number[] | undefined,
  treatmentQuery: string,
  treatmentName: string,
): readonly number[] | undefined {
  // Si el pedido entero es el nombre, sus números son del nombre («Resina clase 2»).
  if (teeth?.length || nameMatches(treatmentName, treatmentQuery)) return teeth;
  return splitTeeth(treatmentQuery)?.teeth ?? teeth;
}

/**
 * El tratamiento del catálogo activo que el doctor nombró. `whenMissing`
 * completa la nota si ninguno coincide (qué puede hacer el modelo entonces).
 */
export async function findCatalogTreatment(
  treatmentsService: TreatmentsService,
  query: string,
  whenMissing: string,
): Promise<Resolved<PricedTreatment>> {
  const active = await treatmentsService.findActive();
  const named = (name: string) =>
    active.filter((treatment) => nameMatches(treatment.name, name));
  const direct = named(query);
  // Si con el texto entero no hay ninguno, se prueba sin las piezas del final.
  const wanted =
    direct.length === 0
      ? (splitTeeth(query)?.name ?? normalizeText(query))
      : normalizeText(query);
  const matches = direct.length === 0 ? named(wanted) : direct;
  const exact = matches.filter((t) => normalizeText(t.name) === wanted);
  const chosen = matches.length === 1 ? matches : exact;
  if (chosen.length === 1) return found(chosen[0]);
  if (matches.length === 0) {
    return instead(
      problem(
        'treatment_not_found',
        `Ningún tratamiento del catálogo coincide con ese nombre. ${whenMissing}`,
      ),
    );
  }
  return instead({
    ambiguousTreatment: true,
    candidates: matches.slice(0, MAX_CANDIDATES).map((t) => t.name),
    note: 'Varios tratamientos coinciden: pregunta cuál y llama otra vez con su nombre completo.',
  });
}

/** Un tratamiento del catálogo activo por nombre; null si no se pidió ninguno. */
export async function findTreatment(
  treatmentsService: TreatmentsService,
  query: string | undefined,
): Promise<Resolved<CatalogTreatment | null>> {
  if (!normalizeText(query ?? '')) return found(null);
  return findCatalogTreatment(
    treatmentsService,
    query ?? '',
    'Pregunta cuál es o propón la cita sin tratamiento.',
  );
}

export function line(
  label: (typeof FIELD)[keyof typeof FIELD],
  value: string,
  locale: ChatLocale,
): ActionProposalLine {
  return { label: tr(label, locale), value };
}

/**
 * Lo que muestra la tarjeta, en el idioma del doctor. `doneDetail` completa
 * «Cita agendada: …»; `confirmDetail`, el botón («Generar QR de Bs. 450,00»).
 */
export function summaryOf(
  kind: ChatActionKind,
  locale: ChatLocale,
  lines: ActionProposalLine[],
  notes: string[],
  doneDetail: string,
  confirmDetail?: string,
): ChatActionSummary {
  const texts = KIND_TEXTS[kind];
  const confirm = tr(texts.confirm, locale);
  return {
    title: tr(texts.title, locale),
    lines,
    note: notes.length > 0 ? notes.join(' ') : null,
    confirmLabel: confirmDetail ? `${confirm} ${confirmDetail}` : confirm,
    doneMessage: `${tr(texts.done, locale)}: ${doneDetail}`,
  };
}

export function whenLong(instant: Date, locale: ChatLocale): string {
  return longDateTime(instant, locale);
}

export function whenShort(instant: Date, locale: ChatLocale): string {
  return shortDateTime(instant, locale);
}
