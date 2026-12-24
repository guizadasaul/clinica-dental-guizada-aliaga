import { CLINIC_UTC_OFFSET } from '../../../appointments/domain/ClinicSchedule.js';
import type { PatientsService } from '../../../patients/application/patients.service.js';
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

/** Un tratamiento del catálogo activo por nombre; null si no se pidió ninguno. */
export async function findTreatment(
  treatmentsService: TreatmentsService,
  query: string | undefined,
): Promise<Resolved<CatalogTreatment | null>> {
  const wanted = normalizeText(query ?? '');
  if (!wanted) return found(null);
  const words = wanted.split(/\s+/);
  const matches = (await treatmentsService.findActive()).filter((treatment) => {
    const name = normalizeText(treatment.name);
    return words.every((word) => name.includes(word));
  });
  const exact = matches.filter((t) => normalizeText(t.name) === wanted);
  const chosen = matches.length === 1 ? matches : exact;
  if (chosen.length === 1) return found(chosen[0]);
  if (matches.length === 0) {
    return instead(
      problem(
        'treatment_not_found',
        'Ningún tratamiento del catálogo coincide con ese nombre. Pregunta cuál es o propón la cita sin tratamiento.',
      ),
    );
  }
  return instead({
    ambiguousTreatment: true,
    candidates: matches.slice(0, MAX_CANDIDATES).map((t) => t.name),
    note: 'Varios tratamientos coinciden: pregunta cuál y llama otra vez con su nombre completo.',
  });
}

export function line(
  label: (typeof FIELD)[keyof typeof FIELD],
  value: string,
  locale: ChatLocale,
): ActionProposalLine {
  return { label: tr(label, locale), value };
}

/** Lo que muestra la tarjeta, en el idioma del doctor. `doneDetail` completa «Cita agendada: …». */
export function summaryOf(
  kind: ChatActionKind,
  locale: ChatLocale,
  lines: ActionProposalLine[],
  notes: string[],
  doneDetail: string,
): ChatActionSummary {
  const texts = KIND_TEXTS[kind];
  return {
    title: tr(texts.title, locale),
    lines,
    note: notes.length > 0 ? notes.join(' ') : null,
    confirmLabel: tr(texts.confirm, locale),
    doneMessage: `${tr(texts.done, locale)}: ${doneDetail}`,
  };
}

export function whenLong(instant: Date, locale: ChatLocale): string {
  return longDateTime(instant, locale);
}

export function whenShort(instant: Date, locale: ChatLocale): string {
  return shortDateTime(instant, locale);
}
