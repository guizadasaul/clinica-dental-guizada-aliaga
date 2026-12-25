import {
  BLACK_CLASSES,
  MOBILITY_GRADES,
} from '../../../shared/validators/clinical-options';
import {
  examFinding,
  medicalHistory,
} from '../../application/testing/clinical-fixtures';
import {
  calendarDay,
  findingsSignature,
  groupFindings,
  medicalHistorySignature,
  modifierCode,
  modifierLabel,
} from './clinical-views';

describe('piezas comunes de la historia clínica', () => {
  describe('groupFindings', () => {
    it('una fila sin grupo es un hallazgo, con su pieza', () => {
      expect(
        groupFindings([
          examFinding({
            code: 'caries_segundo_grado',
            tooth: 16,
            modifier: 'clase_ii',
            description: 'Cara oclusal',
            xray: true,
            notes: 'Controlar',
          }),
        ]),
      ).toEqual([
        {
          diagnosisCode: 'caries_segundo_grado',
          diagnosisName: 'Caries de segundo grado',
          teeth: [16],
          modifierValue: 'clase_ii',
          description: 'Cara oclusal',
          xrayRequested: true,
          notes: 'Controlar',
        },
      ]);
    });

    it('las filas del mismo grupo son un solo hallazgo, con las piezas de menor a mayor', () => {
      const grouped = groupFindings([
        examFinding({ code: 'gingivitis', tooth: 33, group: 'g-1' }),
        examFinding({ code: 'endodoncia', tooth: 21 }),
        examFinding({ code: 'gingivitis', tooth: 31, group: 'g-1' }),
        examFinding({ code: 'gingivitis', tooth: 32, group: 'g-1' }),
      ]);

      expect(grouped.map((item) => [item.diagnosisCode, item.teeth])).toEqual([
        ['endodoncia', [21]],
        ['gingivitis', [31, 32, 33]],
      ]);
    });

    it('dos grupos del mismo diagnóstico siguen siendo dos hallazgos', () => {
      const grouped = groupFindings([
        examFinding({ code: 'gingivitis', tooth: 11, group: 'g-1' }),
        examFinding({ code: 'gingivitis', tooth: 41, group: 'g-2' }),
      ]);

      expect(grouped.map((item) => item.teeth)).toEqual([[11], [41]]);
    });

    it('un hallazgo general no tiene piezas', () => {
      expect(
        groupFindings([examFinding({ code: 'lesion_lengua' })])[0].teeth,
      ).toEqual([]);
    });
  });

  describe('modifierLabel', () => {
    it.each([
      ['clase_ii', 'clase II'],
      ['grado_iv', 'grado IV'],
      ['otro_valor', 'otro_valor'],
    ])('%s se dice «%s»', (value, label) => {
      expect(modifierLabel(value)).toBe(label);
    });

    it('sin modificador no dice nada', () => {
      expect(modifierLabel(null)).toBeNull();
    });
  });

  describe('modifierCode', () => {
    it.each([
      ['clase 2', 'clase_ii'],
      ['Clase II', 'clase_ii'],
      ['ii', 'clase_ii'],
      ['5', 'clase_v'],
      ['clase_iii', 'clase_iii'],
      ['clase IV.', 'clase_iv'],
    ])('«%s» es %s en las clases de Black', (said, code) => {
      expect(modifierCode(said, BLACK_CLASSES)).toBe(code);
    });

    it('lleva el grado de movilidad a su propio código', () => {
      expect(modifierCode('grado 3', MOBILITY_GRADES)).toBe('grado_iii');
      expect(modifierCode('II', MOBILITY_GRADES)).toBe('grado_ii');
    });

    it.each(['clase 6', 'profunda', '', 'grado v'])(
      '«%s» no es ningún valor permitido',
      (said) => {
        expect(modifierCode(said, MOBILITY_GRADES)).toBeNull();
      },
    );
  });

  it('calendarDay devuelve la fecha de calendario guardada, sin correrla de día', () => {
    expect(calendarDay(new Date('2026-03-09T00:00:00Z'))).toBe('2026-03-09');
  });

  describe('findingsSignature', () => {
    const caries = examFinding({
      code: 'caries_segundo_grado',
      tooth: 16,
      modifier: 'clase_ii',
    });
    const gingivitis = [
      examFinding({ code: 'gingivitis', tooth: 31, group: 'g-1' }),
      examFinding({ code: 'gingivitis', tooth: 32, group: 'g-1' }),
    ];

    it('es la misma para los mismos hallazgos en otro orden', () => {
      expect(findingsSignature(groupFindings([caries, ...gingivitis]))).toBe(
        findingsSignature(groupFindings([...gingivitis, caries])),
      );
    });

    it.each([
      ['otra pieza', { tooth: 17 }],
      ['otra clase', { modifier: 'clase_iii' }],
      ['otra descripción', { description: 'Cara distal' }],
      ['una radiografía pedida', { xray: true }],
      ['otra nota', { notes: 'Controlar' }],
    ])('cambia con %s', (_what, change) => {
      const other = examFinding({
        code: 'caries_segundo_grado',
        tooth: 16,
        modifier: 'clase_ii',
        ...change,
      });

      expect(findingsSignature(groupFindings([other]))).not.toBe(
        findingsSignature(groupFindings([caries])),
      );
    });

    it('distingue un hallazgo de varias piezas de uno por pieza', () => {
      const separate = [
        examFinding({ code: 'gingivitis', tooth: 31 }),
        examFinding({ code: 'gingivitis', tooth: 32 }),
      ];

      expect(findingsSignature(groupFindings(separate))).not.toBe(
        findingsSignature(groupFindings(gingivitis)),
      );
    });
  });

  describe('medicalHistorySignature', () => {
    const history = medicalHistory({
      conditions: [
        { code: 'diabetes', name: 'Diabetes', notes: 'Tipo 2' },
        { code: 'asma', name: 'Asma', notes: null },
      ],
      otherDiseases: 'Migraña',
      gestationLmpDate: new Date('2026-10-01T00:00:00Z'),
      anesthesiaReactions: false,
      medications: [
        {
          id: 'm-1',
          drugName: 'Metformina',
          dose: '850 mg',
          frequency: 'cada 12 h',
          startedAt: new Date('2025-01-15T00:00:00Z'),
        },
      ],
    });

    it('sin antecedentes cargados es «none»', () => {
      expect(medicalHistorySignature(null)).toBe('none');
    });

    it('no es «none» para unos antecedentes vacíos: existen', () => {
      expect(medicalHistorySignature(medicalHistory())).not.toBe('none');
    });

    it('no depende del orden ni de cuándo se guardó', () => {
      const reordered = medicalHistory({
        ...history,
        conditions: history.conditions.toReversed(),
        updatedAt: new Date('2026-12-20T10:00:00Z'),
      });

      expect(medicalHistorySignature(reordered)).toBe(
        medicalHistorySignature(history),
      );
    });

    it.each([
      [
        'un antecedente menos',
        { conditions: [{ code: 'asma', name: 'Asma', notes: null }] },
      ],
      [
        'otra nota en un antecedente',
        {
          conditions: [
            { code: 'diabetes', name: 'Diabetes', notes: 'Tipo 1' },
            { code: 'asma', name: 'Asma', notes: null },
          ],
        },
      ],
      ['otras enfermedades', { otherDiseases: 'Migraña; gastritis' }],
      ['la fecha del embarazo', { gestationLmpDate: null }],
      ['la reacción a la anestesia', { anesthesiaReactions: null }],
      ['la medicación', { medications: [] }],
      [
        'la dosis de un medicamento',
        {
          medications: [{ ...history.medications[0], dose: '500 mg' }],
        },
      ],
    ])('cambia si cambia %s', (_what, change) => {
      expect(medicalHistorySignature({ ...history, ...change })).not.toBe(
        medicalHistorySignature(history),
      );
    });
  });
});
