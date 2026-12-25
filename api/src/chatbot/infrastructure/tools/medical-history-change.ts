import type { MedicalHistory } from '../../../patients/domain/MedicalHistory.js';
import { normalizeText } from './clinic-time.js';
import type { TriState } from './dto/doctor-clinical-args.dto.js';

/**
 * Un cambio a los antecedentes médicos, ya resuelto contra el catálogo. Es lo
 * que guarda la propuesta: solo la diferencia. Los antecedentes se reemplazan
 * enteros en cada guardado, así que el conjunto completo se arma recién al
 * confirmar, sobre lo que haya en ese momento (y solo si nadie lo cambió).
 */
export interface MedicalHistoryChange {
  /** Antecedentes nuevos, o uno que ya estaba y cambia de nota. */
  addConditions: { code: string; notes?: string }[];
  /** Códigos de los antecedentes que se quitan. */
  removeConditions: string[];
  /** Medicación nueva, o una que ya estaba y cambia de dosis o frecuencia. */
  addMedications: { drugName: string; dose?: string; frequency?: string }[];
  /** Nombres de los medicamentos que se quitan, como están guardados. */
  removeMedications: string[];
  addOtherDiseases?: string;
  anesthesiaReactions?: TriState;
  /** YYYY-MM-DD. */
  lastPeriodDate?: string;
  notPregnant?: boolean;
}

/** El conjunto completo, como lo recibe PatientsService.upsertMedicalHistory. */
export interface MedicalHistorySet {
  conditions: { code: string; notes?: string }[];
  otherDiseases?: string;
  gestationLmpDate?: Date;
  anesthesiaReactions: boolean | null;
  medications: {
    drugName: string;
    dose?: string;
    frequency?: string;
    startedAt?: Date;
  }[];
}

/** El tope del campo en el panel. */
export const MAX_OTHER_DISEASES = 1000;

const ANESTHESIA: Record<TriState, boolean | null> = {
  yes: true,
  no: false,
  unknown: null,
};

export function anesthesiaValue(state: TriState): boolean | null {
  return ANESTHESIA[state];
}

/** «Sí / No / No sabe» de lo que hay guardado. */
export function anesthesiaState(value: boolean | null): TriState {
  if (value === null) return 'unknown';
  return value ? 'yes' : 'no';
}

/** «lo que había; lo nuevo». */
export function joinOtherDiseases(
  current: string | null,
  added: string | undefined,
): string | undefined {
  const joined = [current, added].filter(Boolean).join('; ');
  return joined || undefined;
}

function conditionsAfter(
  history: MedicalHistory | null,
  change: MedicalHistoryChange,
): MedicalHistorySet['conditions'] {
  const gone = new Set([
    ...change.removeConditions,
    ...change.addConditions.map((condition) => condition.code),
  ]);
  const kept = (history?.conditions ?? [])
    .filter((condition) => !gone.has(condition.code))
    .map((condition) => ({
      code: condition.code,
      ...(condition.notes && { notes: condition.notes }),
    }));
  return [...kept, ...change.addConditions];
}

function medicationsAfter(
  history: MedicalHistory | null,
  change: MedicalHistoryChange,
): MedicalHistorySet['medications'] {
  const current = history?.medications ?? [];
  const removed = new Set(change.removeMedications.map(normalizeText));
  const replaced = new Set(
    change.addMedications.map((medication) =>
      normalizeText(medication.drugName),
    ),
  );
  const kept = current
    .filter((medication) => {
      const name = normalizeText(medication.drugName);
      return !removed.has(name) && !replaced.has(name);
    })
    .map((medication) => ({
      drugName: medication.drugName,
      ...(medication.dose && { dose: medication.dose }),
      ...(medication.frequency && { frequency: medication.frequency }),
      ...(medication.startedAt && { startedAt: medication.startedAt }),
    }));
  // El que cambia de dosis conserva desde cuándo lo toma.
  const added = change.addMedications.map((medication) => {
    const before = current.find(
      (item) =>
        normalizeText(item.drugName) === normalizeText(medication.drugName),
    );
    return {
      ...medication,
      ...(before?.startedAt && { startedAt: before.startedAt }),
    };
  });
  return [...kept, ...added];
}

function gestationAfter(
  history: MedicalHistory | null,
  change: MedicalHistoryChange,
): Date | undefined {
  if (change.notPregnant) return undefined;
  if (change.lastPeriodDate) return new Date(change.lastPeriodDate);
  return history?.gestationLmpDate ?? undefined;
}

/** Los antecedentes completos que quedan: lo que había más el cambio. */
export function applyMedicalHistoryChange(
  history: MedicalHistory | null,
  change: MedicalHistoryChange,
): MedicalHistorySet {
  return {
    conditions: conditionsAfter(history, change),
    otherDiseases: joinOtherDiseases(
      history?.otherDiseases ?? null,
      change.addOtherDiseases,
    ),
    gestationLmpDate: gestationAfter(history, change),
    anesthesiaReactions:
      change.anesthesiaReactions === undefined
        ? (history?.anesthesiaReactions ?? null)
        : anesthesiaValue(change.anesthesiaReactions),
    medications: medicationsAfter(history, change),
  };
}

/** true si el cambio no cambia nada. */
export function isEmptyChange(change: MedicalHistoryChange): boolean {
  return (
    change.addConditions.length === 0 &&
    change.removeConditions.length === 0 &&
    change.addMedications.length === 0 &&
    change.removeMedications.length === 0 &&
    change.addOtherDiseases === undefined &&
    change.anesthesiaReactions === undefined &&
    change.lastPeriodDate === undefined &&
    change.notPregnant !== true
  );
}
