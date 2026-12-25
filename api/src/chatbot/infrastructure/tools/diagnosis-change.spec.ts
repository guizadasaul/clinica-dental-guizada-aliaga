import {
  DIAGNOSES,
  examFinding,
} from '../../application/testing/clinical-fixtures';
import type { FindingRowData } from '../../application/testing/clinical-fixtures';
import { findingsSignature, groupFindings } from './clinical-views';
import type { GroupedFinding } from './clinical-views';
import {
  addFinding,
  applyRemovals,
  resolveAddition,
  toFindingInputs,
} from './diagnosis-change';

const grouped = (...rows: FindingRowData[]): GroupedFinding[] =>
  groupFindings(rows.map(examFinding));

const describeFinding = (finding: GroupedFinding): string =>
  `${finding.diagnosisName} ${finding.teeth.join(',')}`.trim();

/** Caries en la 16, gingivitis en 31-32-33 y una lesión de lengua. */
const CURRENT = grouped(
  {
    code: 'caries_segundo_grado',
    tooth: 16,
    modifier: 'clase_ii',
    description: 'Cara oclusal',
    notes: 'Controlar',
    xray: true,
  },
  { code: 'gingivitis', tooth: 31, group: 'g-1' },
  { code: 'gingivitis', tooth: 32, group: 'g-1' },
  { code: 'gingivitis', tooth: 33, group: 'g-1' },
  { code: 'lesion_lengua' },
);

function valueOf<T>(resolved: { ok: boolean; value?: T; output?: unknown }): T {
  expect(resolved.output).toBeUndefined();
  expect(resolved.ok).toBe(true);
  return resolved.value as T;
}

function outputOf(resolved: { ok: boolean; output?: unknown }): unknown {
  expect(resolved.ok).toBe(false);
  return resolved.output;
}

describe('cambios al diagnóstico', () => {
  describe('toFindingInputs', () => {
    it('arma lo que recibe el servicio: un hallazgo por grupo, sin campos vacíos', () => {
      expect(toFindingInputs(CURRENT)).toEqual([
        {
          diagnosisCode: 'caries_segundo_grado',
          toothNumbers: [16],
          modifierValue: 'clase_ii',
          description: 'Cara oclusal',
          xrayRequested: true,
          notes: 'Controlar',
        },
        { diagnosisCode: 'lesion_lengua', xrayRequested: false },
        {
          diagnosisCode: 'gingivitis',
          toothNumbers: [31, 32, 33],
          xrayRequested: false,
        },
      ]);
    });

    // Lo que el servicio guardaría con esos datos: una fila por pieza, y un
    // grupo propio para cada hallazgo de varias piezas.
    it('ida y vuelta: guardar lo leído sin cambios produce el mismo diagnóstico', () => {
      const saved = toFindingInputs(CURRENT).flatMap((input, index) => {
        const teeth = input.toothNumbers ?? [];
        const base = {
          code: input.diagnosisCode,
          modifier: input.modifierValue,
          description: input.description,
          xray: input.xrayRequested,
          notes: input.notes,
        };
        if (teeth.length === 0) return [examFinding(base)];
        return teeth.map((tooth) =>
          examFinding({
            ...base,
            tooth,
            ...(teeth.length > 1 && { group: `nuevo-${index}` }),
          }),
        );
      });

      expect(findingsSignature(groupFindings(saved))).toBe(
        findingsSignature(CURRENT),
      );
    });
  });

  describe('applyRemovals', () => {
    it('quita el hallazgo nombrado y deja los demás como estaban', () => {
      const { kept, removed } = valueOf(
        applyRemovals(CURRENT, [{ diagnosis: 'caries' }], describeFinding),
      );

      expect(kept.map(describeFinding)).toEqual([
        'Lesión de lengua',
        'Gingivitis 31,32,33',
      ]);
      expect(removed.map(describeFinding)).toEqual([
        'Caries de segundo grado 16',
      ]);
    });

    it('quitar una pieza de un hallazgo de varias lo achica, no lo borra', () => {
      const { kept, removed } = valueOf(
        applyRemovals(
          CURRENT,
          [{ diagnosis: 'gingivitis', teeth: [32] }],
          describeFinding,
        ),
      );

      expect(kept.map(describeFinding)).toContain('Gingivitis 31,33');
      expect(removed.map(describeFinding)).toEqual(['Gingivitis 32']);
    });

    it('quitar todas sus piezas lo borra', () => {
      const { kept } = valueOf(
        applyRemovals(
          CURRENT,
          [{ diagnosis: 'gingivitis', teeth: [31, 32, 33] }],
          describeFinding,
        ),
      );

      expect(kept.map(describeFinding)).toEqual([
        'Caries de segundo grado 16',
        'Lesión de lengua',
      ]);
    });

    it('un hallazgo general se quita por su nombre', () => {
      const { kept } = valueOf(
        applyRemovals(
          CURRENT,
          [{ diagnosis: 'lesión de lengua' }],
          describeFinding,
        ),
      );

      expect(kept).toHaveLength(2);
    });

    it('varios pedidos se aplican uno tras otro', () => {
      const { kept, removed } = valueOf(
        applyRemovals(
          CURRENT,
          [{ diagnosis: 'caries' }, { diagnosis: 'gingivitis', teeth: [31] }],
          describeFinding,
        ),
      );

      expect(kept.map(describeFinding)).toEqual([
        'Lesión de lengua',
        'Gingivitis 32,33',
      ]);
      expect(removed).toHaveLength(2);
    });

    it('lo que no está en su diagnóstico no quita nada y dice qué tiene', () => {
      expect(
        outputOf(
          applyRemovals(
            CURRENT,
            [{ diagnosis: 'endodoncia' }],
            describeFinding,
          ),
        ),
      ).toEqual({
        error: 'finding_not_found',
        asked: 'endodoncia',
        recorded: [
          'Caries de segundo grado 16',
          'Lesión de lengua',
          'Gingivitis 31,32,33',
        ],
        note: expect.stringContaining('recorded') as unknown,
      });
    });

    it('el diagnóstico está, pero no en esa pieza: tampoco quita nada', () => {
      expect(
        outputOf(
          applyRemovals(
            CURRENT,
            [{ diagnosis: 'caries', teeth: [26] }],
            describeFinding,
          ),
        ),
      ).toMatchObject({ error: 'finding_not_found' });
    });

    it('si el mismo diagnóstico está en dos piezas y no dijo cuál, pregunta', () => {
      const two = grouped(
        { code: 'caries_segundo_grado', tooth: 16, modifier: 'clase_ii' },
        { code: 'caries_segundo_grado', tooth: 26, modifier: 'clase_i' },
      );

      expect(
        outputOf(
          applyRemovals(two, [{ diagnosis: 'caries' }], describeFinding),
        ),
      ).toEqual({
        severalFindings: true,
        findings: ['Caries de segundo grado 16', 'Caries de segundo grado 26'],
        note: expect.stringContaining('pregunta cuál') as unknown,
      });
    });

    it('con la pieza dicha, quita solo la de esa pieza', () => {
      const two = grouped(
        { code: 'caries_segundo_grado', tooth: 16, modifier: 'clase_ii' },
        { code: 'caries_segundo_grado', tooth: 26, modifier: 'clase_i' },
      );

      const { kept } = valueOf(
        applyRemovals(
          two,
          [{ diagnosis: 'caries', teeth: [26] }],
          describeFinding,
        ),
      );

      expect(kept.map(describeFinding)).toEqual(['Caries de segundo grado 16']);
    });

    it('si el nombre abarca dos diagnósticos distintos en la misma pieza, pregunta', () => {
      const two = grouped(
        { code: 'caries_primer_grado', tooth: 16, modifier: 'clase_i' },
        { code: 'caries_segundo_grado', tooth: 16, modifier: 'clase_ii' },
      );

      expect(
        outputOf(
          applyRemovals(
            two,
            [{ diagnosis: 'caries', teeth: [16] }],
            describeFinding,
          ),
        ),
      ).toMatchObject({ severalFindings: true });
    });
  });

  describe('resolveAddition', () => {
    it('un diagnóstico de una pieza dictado con varias da un hallazgo por pieza', () => {
      const findings = valueOf(
        resolveAddition(
          {
            diagnosis: 'caries de segundo grado',
            teeth: [26, 16],
            modifier: 'clase 2',
            description: 'Cara oclusal',
            xray: true,
          },
          DIAGNOSES,
        ),
      );

      expect(findings).toEqual([
        {
          diagnosisCode: 'caries_segundo_grado',
          diagnosisName: 'Caries de segundo grado',
          teeth: [16],
          modifierValue: 'clase_ii',
          description: 'Cara oclusal',
          xrayRequested: true,
          notes: null,
        },
        expect.objectContaining({ teeth: [26], modifierValue: 'clase_ii' }),
      ]);
    });

    it('uno de varias piezas queda como un solo hallazgo, con las piezas ordenadas', () => {
      const findings = valueOf(
        resolveAddition(
          { diagnosis: 'gingivitis', teeth: [33, 31, 32] },
          DIAGNOSES,
        ),
      );

      expect(findings).toHaveLength(1);
      expect(findings[0]).toMatchObject({
        diagnosisCode: 'gingivitis',
        teeth: [31, 32, 33],
        modifierValue: null,
        description: null,
        xrayRequested: false,
      });
    });

    it('uno general va sin pieza', () => {
      const findings = valueOf(
        resolveAddition({ diagnosis: 'Lesion de lengua' }, DIAGNOSES),
      );

      expect(findings).toEqual([
        expect.objectContaining({ diagnosisCode: 'lesion_lengua', teeth: [] }),
      ]);
    });

    it('el nombre exacto gana a los que solo lo contienen', () => {
      const findings = valueOf(
        resolveAddition({ diagnosis: 'endodoncia', teeth: [21] }, DIAGNOSES),
      );

      expect(findings[0].diagnosisCode).toBe('endodoncia');
    });

    it('un nombre que abarca varios no elige: devuelve los candidatos', () => {
      expect(
        outputOf(
          resolveAddition(
            { diagnosis: 'caries', teeth: [16], modifier: 'II' },
            DIAGNOSES,
          ),
        ),
      ).toEqual({
        ambiguousDiagnosis: true,
        asked: 'caries',
        candidates: ['Caries de primer grado', 'Caries de segundo grado'],
        note: expect.stringContaining('pregunta cuál') as unknown,
      });
    });

    it('uno que no está en el catálogo devuelve el catálogo, no inventa', () => {
      expect(
        outputOf(
          resolveAddition({ diagnosis: 'bruxismo', teeth: [16] }, DIAGNOSES),
        ),
      ).toEqual({
        error: 'diagnosis_not_found',
        asked: 'bruxismo',
        catalog: DIAGNOSES.map((item) => item.name),
        note: expect.stringContaining('catalog') as unknown,
      });
    });

    it.each([
      [
        'falta la pieza',
        { diagnosis: 'endodoncia' },
        'teeth_required',
        'en qué pieza',
      ],
      [
        'un hallazgo general con pieza',
        { diagnosis: 'lesión de lengua', teeth: [16] },
        'teeth_not_allowed',
        'sin teeth',
      ],
      [
        'falta la clase de Black',
        { diagnosis: 'caries de segundo grado', teeth: [16] },
        'modifier_required',
        'clase de Black',
      ],
      [
        'la clase no es ninguna de las cinco',
        { diagnosis: 'caries de segundo grado', teeth: [16], modifier: 'VI' },
        'modifier_required',
        'clase de Black',
      ],
      [
        'falta el grado de movilidad',
        { diagnosis: 'movilidad dental', teeth: [31] },
        'modifier_required',
        'grado de movilidad',
      ],
      [
        'un diagnóstico sin clase ni grado dictado con una',
        { diagnosis: 'endodoncia', teeth: [21], modifier: 'clase II' },
        'modifier_not_allowed',
        'sin modifier',
      ],
    ])('%s: no arma nada y dice qué falta', (_what, ask, error, note) => {
      expect(outputOf(resolveAddition(ask, DIAGNOSES))).toEqual({
        error,
        note: expect.stringContaining(note) as unknown,
      });
    });

    it('el grado de movilidad se toma de sus propios valores', () => {
      const findings = valueOf(
        resolveAddition(
          { diagnosis: 'movilidad', teeth: [31], modifier: 'grado 2' },
          DIAGNOSES,
        ),
      );

      expect(findings[0].modifierValue).toBe('grado_ii');
    });
  });

  describe('addFinding', () => {
    const DICTATED = { description: false, xray: false };
    const [caries16] = valueOf(
      resolveAddition(
        { diagnosis: 'caries de segundo grado', teeth: [16], modifier: 'III' },
        DIAGNOSES,
      ),
    );

    it('uno nuevo se suma sin reemplazar nada', () => {
      const [endodoncia] = valueOf(
        resolveAddition({ diagnosis: 'endodoncia', teeth: [21] }, DIAGNOSES),
      );

      const step = addFinding(CURRENT, endodoncia, DICTATED);

      expect(step.replaced).toEqual([]);
      expect(step.added).toEqual(endodoncia);
      expect(step.findings).toHaveLength(CURRENT.length + 1);
    });

    it('el mismo diagnóstico en la misma pieza reemplaza al que estaba y conserva su descripción, su nota y la radiografía', () => {
      const step = addFinding(CURRENT, caries16, DICTATED);

      expect(step.replaced.map(describeFinding)).toEqual([
        'Caries de segundo grado 16',
      ]);
      expect(step.added).toMatchObject({
        teeth: [16],
        modifierValue: 'clase_iii',
        description: 'Cara oclusal',
        notes: 'Controlar',
        xrayRequested: true,
      });
      expect(step.findings).toHaveLength(CURRENT.length);
    });

    it('lo que el doctor dictó pisa lo que estaba', () => {
      const step = addFinding(
        CURRENT,
        { ...caries16, description: 'Cara distal', xrayRequested: false },
        { description: true, xray: true },
      );

      expect(step.added).toMatchObject({
        description: 'Cara distal',
        xrayRequested: false,
        notes: 'Controlar',
      });
    });

    it('si ya estaba exactamente así, no hay nada que sumar', () => {
      const same = addFinding(
        CURRENT,
        { ...caries16, modifierValue: 'clase_ii' },
        DICTATED,
      );

      expect(same.added).toBeNull();
      expect(same.replaced).toEqual([]);
      expect(findingsSignature(same.findings)).toBe(findingsSignature(CURRENT));
    });

    it('otro diagnóstico en la misma pieza no reemplaza nada', () => {
      const [first] = valueOf(
        resolveAddition(
          { diagnosis: 'caries de primer grado', teeth: [16], modifier: 'I' },
          DIAGNOSES,
        ),
      );

      const step = addFinding(CURRENT, first, DICTATED);

      expect(step.replaced).toEqual([]);
      expect(step.findings).toHaveLength(CURRENT.length + 1);
    });

    it('uno de varias piezas que pisa parte de otro le saca solo esas piezas', () => {
      const [gingivitis] = valueOf(
        resolveAddition(
          { diagnosis: 'gingivitis', teeth: [33, 34] },
          DIAGNOSES,
        ),
      );

      const step = addFinding(CURRENT, gingivitis, DICTATED);

      expect(step.replaced.map(describeFinding)).toEqual(['Gingivitis 33']);
      expect(step.findings.map(describeFinding)).toEqual([
        'Caries de segundo grado 16',
        'Lesión de lengua',
        'Gingivitis 31,32',
        'Gingivitis 33,34',
      ]);
    });

    it('un hallazgo general repetido no se duplica', () => {
      const [lesion] = valueOf(
        resolveAddition({ diagnosis: 'lesión de lengua' }, DIAGNOSES),
      );

      expect(addFinding(CURRENT, lesion, DICTATED).added).toBeNull();
    });
  });
});
