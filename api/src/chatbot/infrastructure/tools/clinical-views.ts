import type { ClinicalExam } from '../../../patients/domain/ClinicalExam.js';
import type { DentalExamFinding } from '../../../patients/domain/DentalExamFinding.js';
import type { HygieneHabits } from '../../../patients/domain/HygieneHabits.js';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory.js';
import { normalizeText } from './clinic-time.js';

/**
 * Piezas comunes de las herramientas de la historia clínica: cómo se agrupa
 * un diagnóstico, cómo se nombra un modificador y cómo se compara lo que hay
 * guardado con lo que mostró una tarjeta.
 */

/** Un hallazgo como lo carga el doctor: uno solo aunque abarque varias piezas. */
export interface GroupedFinding {
  diagnosisCode: string;
  diagnosisName: string;
  /** De menor a mayor. Vacío = hallazgo general, sin pieza. */
  teeth: number[];
  modifierValue: string | null;
  description: string | null;
  xrayRequested: boolean;
  notes: string | null;
}

function toGrouped(first: DentalExamFinding, teeth: number[]): GroupedFinding {
  return {
    diagnosisCode: first.diagnosisCode,
    diagnosisName: first.diagnosisName,
    teeth: teeth.toSorted((a, b) => a - b),
    modifierValue: first.modifierValue,
    description: first.description,
    xrayRequested: first.xrayRequested,
    notes: first.notes,
  };
}

function teethOf(rows: readonly DentalExamFinding[]): number[] {
  return rows.flatMap((row) =>
    row.toothNumber === null ? [] : [row.toothNumber],
  );
}

/**
 * El examen guarda una fila por pieza; las de un mismo hallazgo comparten
 * `applicationGroupId`. Las junta igual que la pantalla del diagnóstico, para
 * que volver a guardar lo leído produzca el mismo examen.
 */
export function groupFindings(
  findings: readonly DentalExamFinding[],
): GroupedFinding[] {
  const groups = new Map<string, DentalExamFinding[]>();
  const grouped: GroupedFinding[] = [];
  for (const finding of findings) {
    if (finding.applicationGroupId === null) {
      grouped.push(toGrouped(finding, teethOf([finding])));
      continue;
    }
    const rows = groups.get(finding.applicationGroupId) ?? [];
    rows.push(finding);
    groups.set(finding.applicationGroupId, rows);
  }
  for (const rows of groups.values()) {
    grouped.push(toGrouped(rows[0], teethOf(rows)));
  }
  return grouped;
}

const MODIFIER_LABEL: Record<string, string> = {
  clase_i: 'clase I',
  clase_ii: 'clase II',
  clase_iii: 'clase III',
  clase_iv: 'clase IV',
  clase_v: 'clase V',
  grado_i: 'grado I',
  grado_ii: 'grado II',
  grado_iii: 'grado III',
  grado_iv: 'grado IV',
};

/** «clase II», «grado I»: como lo dice el doctor, no el código guardado. */
export function modifierLabel(value: string | null): string | null {
  return value === null ? null : (MODIFIER_LABEL[value] ?? value);
}

const ROMAN: Record<string, string> = {
  '1': 'i',
  '2': 'ii',
  '3': 'iii',
  '4': 'iv',
  '5': 'v',
};

/**
 * El código de un modificador dictado de cualquier forma («clase 2», «II»,
 * «grado iii») dentro de los que admite ese diagnóstico; null si no es ninguno.
 */
export function modifierCode(
  said: string,
  allowed: readonly string[],
): string | null {
  const words = normalizeText(said).match(/[a-z0-9]+/g) ?? [];
  const last = words.at(-1) ?? '';
  const numeral = ROMAN[last] ?? last;
  return allowed.find((code) => code.endsWith(`_${numeral}`)) ?? null;
}

/** Una fecha de calendario guardada a medianoche UTC, como YYYY-MM-DD. */
export function calendarDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Por pieza, y los generales al final: así se leen en el odontograma. */
export function byFirstTooth(a: GroupedFinding, b: GroupedFinding): number {
  return (
    (a.teeth[0] ?? Number.MAX_SAFE_INTEGER) -
    (b.teeth[0] ?? Number.MAX_SAFE_INTEGER)
  );
}

/** Sí / No / No sabe: null es un valor de la ficha, no un dato que falta. */
export function triState(value: boolean | null): string {
  if (value === null) return 'no sabe';
  return value ? 'sí' : 'no';
}

const BRUSHING_LABEL: Record<string, string> = {
  once_daily: '1 vez al día',
  twice_daily: '2 veces al día',
  thrice_daily: '3 veces al día',
  more_than_thrice: 'más de 3 veces al día',
  occasionally: 'ocasionalmente',
};

/** El examen clínico, igual para el doctor y para el propio paciente. */
export function clinicalExamView(exam: ClinicalExam | null) {
  if (!exam) return null;
  return {
    date: calendarDay(exam.examDate),
    tartar: exam.tartar,
    saburra: exam.saburra,
    bacterialPlaque: exam.bacterialPlaque,
    halitosis: exam.halitosis,
    ...(exam.occlusion && { occlusion: exam.occlusion }),
  };
}

/** Los hábitos de higiene, igual para el doctor y para el propio paciente. */
export function hygieneView(habits: HygieneHabits | null) {
  if (!habits) return null;
  return {
    usesToothbrush: habits.usesToothbrush,
    ...(habits.brushingFrequency && {
      brushingFrequency:
        BRUSHING_LABEL[habits.brushingFrequency] ?? habits.brushingFrequency,
    }),
    usesDentalFloss: habits.usesDentalFloss,
    usesToothpick: habits.usesToothpick,
    brushesTongue: habits.brushesTongue,
    usesMouthwash: habits.usesMouthwash,
  };
}

/** Lo que identifica un hallazgo al compararlo con otro, sin importar el orden. */
function findingKey(finding: GroupedFinding): string {
  return JSON.stringify([
    finding.diagnosisCode,
    finding.teeth,
    finding.modifierValue,
    finding.description,
    finding.xrayRequested,
    finding.notes,
  ]);
}

/** Firma de un conjunto de hallazgos: igual si son los mismos, en cualquier orden. */
export function findingsSignature(findings: readonly GroupedFinding[]): string {
  return findings
    .map(findingKey)
    .toSorted((a, b) => a.localeCompare(b))
    .join('|');
}

/**
 * Firma de los antecedentes tal como están guardados. La propuesta la guarda
 * al armarse y el manejador la compara al confirmar: `upsertMedicalHistory`
 * reemplaza el conjunto entero, así que confirmar sobre una ficha que cambió
 * borraría lo que otro acaba de cargar.
 */
export function medicalHistorySignature(
  history: MedicalHistory | null,
): string {
  if (!history) return 'none';
  return JSON.stringify([
    history.conditions
      .map((condition) => [condition.code, condition.notes])
      .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
    history.otherDiseases,
    history.gestationLmpDate ? calendarDay(history.gestationLmpDate) : null,
    history.anesthesiaReactions,
    history.medications
      .map((medication) => [
        medication.drugName,
        medication.dose,
        medication.frequency,
        medication.startedAt ? calendarDay(medication.startedAt) : null,
      ])
      .toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
  ]);
}
