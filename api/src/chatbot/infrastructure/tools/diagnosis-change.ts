import type { Diagnosis } from '../../../diagnoses/domain/Diagnosis.js';
import type { DiagnosisModifier } from '../../../diagnoses/domain/DiagnosisScope.js';
import {
  BLACK_CLASSES,
  MOBILITY_GRADES,
} from '../../../shared/validators/clinical-options.js';
import { findingsSignature, modifierCode } from './clinical-views.js';
import type { GroupedFinding } from './clinical-views.js';
import type {
  FindingToAddDto,
  FindingToRemoveDto,
} from './dto/doctor-clinical-args.dto.js';
import { found, instead, namedLike, problem } from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Cómo cambia un diagnóstico cuando el doctor dicta «agrégale…» o «quítale…».
 * El examen dental se guarda entero en cada versión, así que el cambio se
 * aplica sobre los hallazgos vigentes y sale el conjunto completo de la
 * versión nueva. Funciones puras: las usa la herramienta para armar la
 * tarjeta, y se prueban sin base de datos.
 */

/** Un hallazgo como lo recibe PatientsService.createDentalExam. */
export interface FindingInput {
  diagnosisCode: string;
  toothNumbers?: number[];
  modifierValue?: string;
  description?: string;
  xrayRequested?: boolean;
  notes?: string;
}

/** El tope del panel para un examen. */
export const MAX_EXAM_FINDINGS = 100;

export const MODIFIER_VALUES: Record<DiagnosisModifier, readonly string[]> = {
  none: [],
  black_class: BLACK_CLASSES,
  mobility_grade: MOBILITY_GRADES,
};

const MODIFIER_QUESTION: Record<DiagnosisModifier, string> = {
  none: '',
  black_class: 'la clase de Black (I a V)',
  mobility_grade: 'el grado de movilidad (I a IV)',
};

/** Lo que hay que mandar para guardar esos hallazgos tal cual. */
export function toFindingInputs(
  findings: readonly GroupedFinding[],
): FindingInput[] {
  return findings.map((finding) => ({
    diagnosisCode: finding.diagnosisCode,
    ...(finding.teeth.length > 0 && { toothNumbers: finding.teeth }),
    ...(finding.modifierValue && { modifierValue: finding.modifierValue }),
    ...(finding.description && { description: finding.description }),
    xrayRequested: finding.xrayRequested,
    ...(finding.notes && { notes: finding.notes }),
  }));
}

function sameFinding(a: GroupedFinding, b: GroupedFinding): boolean {
  return findingsSignature([a]) === findingsSignature([b]);
}

/** El hallazgo sin esas piezas; ninguno si no le queda pieza (o si era general). */
function without(
  finding: GroupedFinding,
  teeth: ReadonlySet<number>,
): GroupedFinding[] {
  const remaining = finding.teeth.filter((tooth) => !teeth.has(tooth));
  return remaining.length > 0 ? [{ ...finding, teeth: remaining }] : [];
}

/** La parte del hallazgo que cae en esas piezas (entero, si era general). */
function partOn(
  finding: GroupedFinding,
  teeth: ReadonlySet<number>,
): GroupedFinding {
  return {
    ...finding,
    teeth: finding.teeth.filter((tooth) => teeth.has(tooth)),
  };
}

/** Los hallazgos vigentes, con lo que quedó fuera. */
export interface Removal {
  kept: GroupedFinding[];
  removed: GroupedFinding[];
}

function removeOne(
  findings: readonly GroupedFinding[],
  ask: FindingToRemoveDto,
  describe: (finding: GroupedFinding) => string,
): Resolved<Removal> {
  const teeth = new Set(ask.teeth ?? []);
  const candidates = namedLike(
    findings,
    (item) => item.diagnosisName,
    ask.diagnosis,
  );
  const touched =
    teeth.size > 0
      ? candidates.filter((item) =>
          item.teeth.some((tooth) => teeth.has(tooth)),
        )
      : candidates;
  if (touched.length === 0) {
    return instead({
      error: 'finding_not_found',
      asked: ask.diagnosis,
      recorded: findings.map(describe),
      note: 'Ese hallazgo no está en su diagnóstico: los que tiene están en recorded. Díselo.',
    });
  }
  const kinds = new Set(touched.map((item) => item.diagnosisCode));
  if (kinds.size > 1 || (teeth.size === 0 && touched.length > 1)) {
    return instead({
      severalFindings: true,
      findings: touched.map(describe),
      note: 'Varios hallazgos coinciden: pregunta cuál (diagnóstico y pieza) y llama otra vez.',
    });
  }
  const hit = new Set(touched);
  return found({
    kept: findings.flatMap((item) => {
      if (!hit.has(item)) return [item];
      return teeth.size > 0 ? without(item, teeth) : [];
    }),
    removed: touched.map((item) =>
      teeth.size > 0 ? partOn(item, teeth) : item,
    ),
  });
}

/** Quita, de a uno, lo que el doctor pidió quitar. */
export function applyRemovals(
  findings: readonly GroupedFinding[],
  asks: readonly FindingToRemoveDto[],
  describe: (finding: GroupedFinding) => string,
): Resolved<Removal> {
  let kept = [...findings];
  const removed: GroupedFinding[] = [];
  for (const ask of asks) {
    const step = removeOne(kept, ask, describe);
    if (!step.ok) return step;
    kept = step.value.kept;
    removed.push(...step.value.removed);
  }
  return found({ kept, removed });
}

function modifierOf(
  diagnosis: Diagnosis,
  said: string | undefined,
): Resolved<string | null> {
  const allowed = MODIFIER_VALUES[diagnosis.modifier];
  if (allowed.length === 0) {
    return said
      ? instead(
          problem(
            'modifier_not_allowed',
            `«${diagnosis.name}» no lleva clase ni grado: llama otra vez sin modifier.`,
          ),
        )
      : found(null);
  }
  const code = said ? modifierCode(said, allowed) : null;
  return code
    ? found(code)
    : instead(
        problem(
          'modifier_required',
          `Falta ${MODIFIER_QUESTION[diagnosis.modifier]} de «${diagnosis.name}»: pregúntasela.`,
        ),
      );
}

function teethOf(
  diagnosis: Diagnosis,
  teeth: readonly number[],
): Resolved<number[][]> {
  if (diagnosis.scope === 'general') {
    return teeth.length > 0
      ? instead(
          problem(
            'teeth_not_allowed',
            `«${diagnosis.name}» es un hallazgo general, sin pieza: llama otra vez sin teeth.`,
          ),
        )
      : found([[]]);
  }
  if (teeth.length === 0) {
    return instead(
      problem(
        'teeth_required',
        `Falta en qué pieza está «${diagnosis.name}»: pregúntasela.`,
      ),
    );
  }
  const sorted = teeth.toSorted((a, b) => a - b);
  // Uno por pieza, o uno solo que abarca varias: como lo define el catálogo.
  return found(
    diagnosis.scope === 'single_tooth'
      ? sorted.map((tooth) => [tooth])
      : [sorted],
  );
}

/** Los hallazgos nuevos que salen de un pedido, ya validados contra el catálogo. */
export function resolveAddition(
  ask: FindingToAddDto,
  catalog: readonly Diagnosis[],
): Resolved<GroupedFinding[]> {
  const matches = namedLike(catalog, (item) => item.name, ask.diagnosis);
  if (matches.length === 0) {
    return instead({
      error: 'diagnosis_not_found',
      asked: ask.diagnosis,
      catalog: catalog.map((item) => item.name),
      note: 'Los diagnósticos se eligen de catalog, con ese nombre: si uno es claramente el que dijo, llama otra vez con él; si no, pregúntale cuál.',
    });
  }
  if (matches.length > 1) {
    return instead({
      ambiguousDiagnosis: true,
      asked: ask.diagnosis,
      candidates: matches.map((item) => item.name),
      note: 'Varios diagnósticos coinciden: pregunta cuál y llama otra vez con su nombre completo.',
    });
  }
  const [diagnosis] = matches;
  const teeth = teethOf(diagnosis, ask.teeth ?? []);
  if (!teeth.ok) return teeth;
  const modifier = modifierOf(diagnosis, ask.modifier);
  if (!modifier.ok) return modifier;
  return found(
    teeth.value.map((group) => ({
      diagnosisCode: diagnosis.code,
      diagnosisName: diagnosis.name,
      teeth: group,
      modifierValue: modifier.value,
      description: ask.description ?? null,
      xrayRequested: ask.xray ?? false,
      notes: null,
    })),
  );
}

/** Los hallazgos después de sumar uno, y lo que ese reemplazó. */
export interface Addition {
  findings: GroupedFinding[];
  /** Vacío si no reemplaza nada; null en `added` si ya estaba igual. */
  replaced: GroupedFinding[];
  added: GroupedFinding | null;
}

/**
 * Suma un hallazgo. Si ese diagnóstico ya estaba en esas piezas, el nuevo lo
 * reemplaza (cambiar la clase de una caries no deja dos caries en la pieza) y
 * conserva la descripción, las notas y el pedido de radiografía que tenía,
 * salvo que se dicten otros.
 */
export function addFinding(
  findings: readonly GroupedFinding[],
  asked: GroupedFinding,
  given: { description: boolean; xray: boolean },
): Addition {
  const teeth = new Set(asked.teeth);
  const clashes = (item: GroupedFinding): boolean =>
    item.diagnosisCode === asked.diagnosisCode &&
    (teeth.size === 0
      ? item.teeth.length === 0
      : item.teeth.some((tooth) => teeth.has(tooth)));
  const replaced = findings.filter(clashes).map((item) => partOn(item, teeth));
  const before = replaced.length === 1 ? replaced[0] : null;
  const added: GroupedFinding = {
    ...asked,
    description: given.description
      ? asked.description
      : (before?.description ?? null),
    xrayRequested: given.xray
      ? asked.xrayRequested
      : (before?.xrayRequested ?? false),
    notes: before?.notes ?? null,
  };
  if (before && sameFinding(before, added)) {
    return { findings: [...findings], replaced: [], added: null };
  }
  return {
    findings: [
      ...findings.flatMap((item) =>
        clashes(item) ? without(item, teeth) : [item],
      ),
      added,
    ],
    replaced,
    added,
  };
}
