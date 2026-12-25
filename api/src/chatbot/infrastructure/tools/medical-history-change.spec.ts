import { medicalHistory } from '../../application/testing/clinical-fixtures';
import {
  anesthesiaState,
  anesthesiaValue,
  applyMedicalHistoryChange,
  isEmptyChange,
  joinOtherDiseases,
} from './medical-history-change';
import type { MedicalHistoryChange } from './medical-history-change';

const NOTHING: MedicalHistoryChange = {
  addConditions: [],
  removeConditions: [],
  addMedications: [],
  removeMedications: [],
};

const SINCE = new Date('2025-01-15T00:00:00Z');
const LMP = new Date('2026-10-01T00:00:00Z');

/** Diabetes con nota, asma, metformina desde 2025, embarazada, sin reacción a la anestesia. */
const HISTORY = medicalHistory({
  conditions: [
    { code: 'diabetes', name: 'Diabetes', notes: 'Tipo 2' },
    { code: 'asma', name: 'Asma', notes: null },
  ],
  otherDiseases: 'Migraña',
  gestationLmpDate: LMP,
  anesthesiaReactions: false,
  medications: [
    {
      id: 'm-1',
      drugName: 'Metformina',
      dose: '850 mg',
      frequency: 'cada 12 h',
      startedAt: SINCE,
    },
    {
      id: 'm-2',
      drugName: 'Salbutamol',
      dose: null,
      frequency: null,
      startedAt: null,
    },
  ],
});

describe('cambios a los antecedentes médicos', () => {
  it('un cambio vacío deja el conjunto que había, entero', () => {
    expect(applyMedicalHistoryChange(HISTORY, NOTHING)).toEqual({
      conditions: [{ code: 'diabetes', notes: 'Tipo 2' }, { code: 'asma' }],
      otherDiseases: 'Migraña',
      gestationLmpDate: LMP,
      anesthesiaReactions: false,
      medications: [
        {
          drugName: 'Metformina',
          dose: '850 mg',
          frequency: 'cada 12 h',
          startedAt: SINCE,
        },
        { drugName: 'Salbutamol' },
      ],
    });
  });

  it('sin antecedentes previos, el conjunto es solo el cambio', () => {
    expect(
      applyMedicalHistoryChange(null, {
        ...NOTHING,
        addConditions: [{ code: 'alergias', notes: 'Penicilina' }],
        anesthesiaReactions: 'yes',
      }),
    ).toEqual({
      conditions: [{ code: 'alergias', notes: 'Penicilina' }],
      otherDiseases: undefined,
      gestationLmpDate: undefined,
      anesthesiaReactions: true,
      medications: [],
    });
  });

  describe('antecedentes', () => {
    it('suma uno nuevo sin tocar los que había', () => {
      const { conditions } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        addConditions: [{ code: 'hipertension' }],
      });

      expect(conditions).toEqual([
        { code: 'diabetes', notes: 'Tipo 2' },
        { code: 'asma' },
        { code: 'hipertension' },
      ]);
    });

    it('quita solo el pedido', () => {
      const { conditions } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        removeConditions: ['asma'],
      });

      expect(conditions).toEqual([{ code: 'diabetes', notes: 'Tipo 2' }]);
    });

    it('uno que ya estaba y cambia de nota no queda repetido', () => {
      const { conditions } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        addConditions: [{ code: 'diabetes', notes: 'Tipo 1' }],
      });

      expect(conditions).toEqual([
        { code: 'asma' },
        { code: 'diabetes', notes: 'Tipo 1' },
      ]);
    });
  });

  describe('medicación', () => {
    it('suma un medicamento nuevo', () => {
      const { medications } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        addMedications: [{ drugName: 'Losartán', dose: '50 mg' }],
      });

      expect(medications.map((item) => item.drugName)).toEqual([
        'Metformina',
        'Salbutamol',
        'Losartán',
      ]);
    });

    it('quita el pedido aunque venga con otras mayúsculas o sin tilde', () => {
      const { medications } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        removeMedications: ['METFORMINA'],
      });

      expect(medications).toEqual([{ drugName: 'Salbutamol' }]);
    });

    it('el que cambia de dosis no queda repetido y conserva desde cuándo lo toma', () => {
      const { medications } = applyMedicalHistoryChange(HISTORY, {
        ...NOTHING,
        addMedications: [
          { drugName: 'Metformina', dose: '500 mg', frequency: 'cada 12 h' },
        ],
      });

      expect(medications).toEqual([
        { drugName: 'Salbutamol' },
        {
          drugName: 'Metformina',
          dose: '500 mg',
          frequency: 'cada 12 h',
          startedAt: SINCE,
        },
      ]);
    });
  });

  describe('otras enfermedades', () => {
    it('lo nuevo se suma a lo que había', () => {
      expect(joinOtherDiseases('Migraña', 'gastritis')).toBe(
        'Migraña; gastritis',
      );
      expect(
        applyMedicalHistoryChange(HISTORY, {
          ...NOTHING,
          addOtherDiseases: 'gastritis',
        }).otherDiseases,
      ).toBe('Migraña; gastritis');
    });

    it('sin nada previo queda solo lo nuevo, y sin nada de nada, sin dato', () => {
      expect(joinOtherDiseases(null, 'gastritis')).toBe('gastritis');
      expect(joinOtherDiseases(null, undefined)).toBeUndefined();
      expect(joinOtherDiseases('Migraña', undefined)).toBe('Migraña');
    });
  });

  describe('embarazo', () => {
    it('una fecha nueva reemplaza la que había', () => {
      expect(
        applyMedicalHistoryChange(HISTORY, {
          ...NOTHING,
          lastPeriodDate: '2026-11-05',
        }).gestationLmpDate,
      ).toEqual(new Date('2026-11-05T00:00:00Z'));
    });

    it('«ya no» borra la fecha', () => {
      expect(
        applyMedicalHistoryChange(HISTORY, { ...NOTHING, notPregnant: true })
          .gestationLmpDate,
      ).toBeUndefined();
    });
  });

  describe('reacción a la anestesia', () => {
    it.each([
      ['yes', true],
      ['no', false],
      ['unknown', null],
    ] as const)('«%s» se guarda como %p', (state, value) => {
      expect(anesthesiaValue(state)).toBe(value);
      expect(anesthesiaState(value)).toBe(state);
      expect(
        applyMedicalHistoryChange(HISTORY, {
          ...NOTHING,
          anesthesiaReactions: state,
        }).anesthesiaReactions,
      ).toBe(value);
    });

    it('si no se nombra, queda lo guardado', () => {
      expect(
        applyMedicalHistoryChange(
          medicalHistory({ anesthesiaReactions: true }),
          NOTHING,
        ).anesthesiaReactions,
      ).toBe(true);
    });
  });

  describe('isEmptyChange', () => {
    it('un cambio sin nada no cambia nada', () => {
      expect(isEmptyChange(NOTHING)).toBe(true);
      expect(isEmptyChange({ ...NOTHING, notPregnant: false })).toBe(true);
    });

    it.each<[string, Partial<MedicalHistoryChange>]>([
      ['un antecedente que se suma', { addConditions: [{ code: 'asma' }] }],
      ['un antecedente que se quita', { removeConditions: ['asma'] }],
      ['un medicamento que se suma', { addMedications: [{ drugName: 'X' }] }],
      ['un medicamento que se quita', { removeMedications: ['X'] }],
      ['otras enfermedades', { addOtherDiseases: 'gastritis' }],
      ['la anestesia', { anesthesiaReactions: 'unknown' }],
      ['la fecha del embarazo', { lastPeriodDate: '2026-11-05' }],
      ['«ya no está embarazada»', { notPregnant: true }],
    ])('%s sí es un cambio', (_what, change) => {
      expect(isEmptyChange({ ...NOTHING, ...change })).toBe(false);
    });
  });
});
