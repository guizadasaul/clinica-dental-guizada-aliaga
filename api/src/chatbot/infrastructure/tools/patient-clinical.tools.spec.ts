import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { PatientsService } from '../../../patients/application/patients.service';
import { ClinicalExam } from '../../../patients/domain/ClinicalExam';
import { HygieneHabits } from '../../../patients/domain/HygieneHabits';
import type { PatientClinicalRecord } from '../../../patients/domain/PatientClinicalRecord';
import {
  dentalExam,
  medicalHistory,
  patientRecord,
} from '../../application/testing/clinical-fixtures';
import { doctorActor } from '../../application/testing/doctor-fixtures';
import {
  toolContext,
  WEB_PUBLIC,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ChatChannel } from '../../domain/ChatChannel';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { GetMyClinicalRecordTool } from './patient-clinical.tools';

const patient: ChatActor = {
  kind: 'user',
  userId: 'u-ana',
  role: UserRole.PATIENT,
  patientId: 'p-ana',
};

const AT = new Date('2026-12-01T15:00:00Z');

/** La historia clínica inicial de Ana Rojas, con cada parte cargada. */
function fullRecord(): PatientClinicalRecord {
  return {
    patient: patientRecord({ consultationReason: 'Dolor en una muela' })
      .patient!,
    medicalHistory: medicalHistory({
      conditions: [
        {
          code: 'alergias',
          name: 'Alergias',
          notes: 'Nota interna del doctor',
        },
        { code: 'asma', name: 'Asma', notes: null },
      ],
      otherDiseases: 'Gastritis',
      anesthesiaReactions: false,
      gestationLmpDate: new Date('2026-09-01T00:00:00Z'),
      gestationTrimester: 2,
      medications: [
        {
          id: 'm-1',
          drugName: 'Salbutamol',
          dose: '100 mcg',
          frequency: 'si hace falta',
          startedAt: new Date('2024-03-01T00:00:00Z'),
        },
        {
          id: 'm-2',
          drugName: 'Omeprazol',
          dose: null,
          frequency: null,
          startedAt: null,
        },
      ],
    }),
    hygieneHabits: new HygieneHabits(
      'h-1',
      'p-ana',
      true,
      'twice_daily',
      false,
      false,
      true,
      false,
      AT,
    ),
    clinicalExam: new ClinicalExam(
      'ce-1',
      'p-ana',
      true,
      false,
      true,
      false,
      'Clase I',
      new Date('2026-12-01T00:00:00Z'),
      AT,
    ),
    initialDiagnosis: dentalExam(
      [
        {
          code: 'caries_segundo_grado',
          tooth: 26,
          modifier: 'clase_ii',
          description: 'Cara oclusal',
          xray: true,
          notes: 'Nota interna del hallazgo',
        },
        { code: 'gingivitis', tooth: 11, group: 'g-1' },
        { code: 'gingivitis', tooth: 21, group: 'g-1' },
        { code: 'lesion_lengua' },
      ],
      {
        version: 3,
        changeReason: 'Motivo interno de la corrección',
        notes: 'Control en seis meses',
      },
    ),
  };
}

const EMPTY_RECORD: PatientClinicalRecord = {
  patient: patientRecord().patient!,
  medicalHistory: null,
  hygieneHabits: null,
  clinicalExam: null,
  initialDiagnosis: null,
};

describe('get_my_clinical_record: la historia clínica del propio paciente', () => {
  const patientsService = { findInitialClinicalRecord: jest.fn() };
  const tool = () =>
    new GetMyClinicalRecordTool(patientsService as unknown as PatientsService);
  const data = async (
    args: { section?: string } = {},
    context = WEB_SESSION,
  ): Promise<Record<string, unknown>> => {
    const result = await tool().execute(patient, args as never, context);
    return (
      result instanceof ToolOutputWithLinks ? result.data : result
    ) as Record<string, unknown>;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    patientsService.findInitialClinicalRecord.mockResolvedValue(fullRecord());
  });

  describe('quién puede leerla', () => {
    it.each([
      ['por WhatsApp con solo el número de su ficha', WHATSAPP_PHONE],
      ['sin identidad comprobada en la web', WEB_PUBLIC],
      [
        'por WhatsApp sin que se sepa quién es',
        toolContext({ channel: ChatChannel.WHATSAPP, assurance: 'none' }),
      ],
    ])(
      '%s no lee nada, aunque la herramienta se ejecute',
      async (_where, context) => {
        await expect(tool().execute(patient, {}, context)).resolves.toEqual({
          error: 'not_allowed',
        });
        expect(
          patientsService.findInitialClinicalRecord,
        ).not.toHaveBeenCalled();
      },
    );

    it.each<[string, ChatActor]>([
      ['un paciente sin ficha', { ...patient, patientId: null }],
      ['un visitante', { kind: 'anonymous' }],
      ['un doctor', doctorActor],
      [
        'el administrador',
        { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
      ],
    ])('%s no lee la historia de nadie', async (_who, actor) => {
      await expect(tool().execute(actor, {}, WEB_SESSION)).resolves.toEqual({
        error: 'no_patient_profile',
        note: 'El usuario todavía no tiene ficha de paciente en la clínica.',
      });
      expect(patientsService.findInitialClinicalRecord).not.toHaveBeenCalled();
    });

    it('lee la ficha del actor, que resolvió el servidor: no hay forma de pedir otra', async () => {
      await tool().execute(patient, {}, WEB_SESSION);
      await tool().execute(
        { ...patient, patientId: 'p-bruno' },
        {},
        WHATSAPP_LINKED,
      );

      expect(patientsService.findInitialClinicalRecord.mock.calls).toEqual([
        ['p-ana'],
        ['p-bruno'],
      ]);
    });

    it('va detrás del interruptor de la historia clínica y no propone nada', () => {
      expect(toolFeatures('get_my_clinical_record')).toEqual(['clinical']);
      expect(isProposalTool('get_my_clinical_record')).toBe(false);
    });
  });

  describe('qué muestra', () => {
    it('trae lo mismo que "Mis datos": antecedentes, higiene, examen y diagnóstico inicial', async () => {
      await expect(data()).resolves.toEqual({
        note: expect.stringContaining('no lo interpretes') as string,
        medicalHistory: {
          conditions: ['Alergias', 'Asma'],
          otherDiseases: 'Gastritis',
          medications: [
            { drug: 'Salbutamol', dose: '100 mcg', frequency: 'si hace falta' },
            { drug: 'Omeprazol' },
          ],
          anesthesiaReactions: 'no',
          pregnancyTrimester: 2,
        },
        firstVisitReason: 'Dolor en una muela',
        hygiene: {
          usesToothbrush: true,
          brushingFrequency: '2 veces al día',
          usesDentalFloss: false,
          usesToothpick: false,
          brushesTongue: true,
          usesMouthwash: false,
        },
        clinicalExam: {
          date: '2026-12-01',
          tartar: true,
          saburra: false,
          bacterialPlaque: true,
          halitosis: false,
          occlusion: 'Clase I',
        },
        initialDiagnosis: {
          date: '2026-12-01',
          recordedBy: 'Dra. Lucía Mamani',
          notes: 'Control en seis meses',
          totalFindings: 3,
          findings: [
            { diagnosis: 'Gingivitis', teeth: 'piezas 11, 21' },
            {
              diagnosis: 'Caries de segundo grado',
              teeth: 'pieza 26',
              modifier: 'clase II',
              description: 'Cara oclusal',
              xrayRequested: true,
            },
            { diagnosis: 'Lesión de lengua' },
          ],
        },
        buttons: ['Ver mis datos'],
        buttonsNote: expect.any(String) as string,
      });
    });

    it('nunca lleva lo que su pantalla no muestra: notas internas, versiones, su documento ni ningún id', async () => {
      const text = JSON.stringify(await data());

      for (const hidden of [
        'Nota interna del doctor',
        'Nota interna del hallazgo',
        'Motivo interno de la corrección',
        '2026-09-01', // la fecha de su última menstruación
        '2024-03-01', // desde cuándo toma un medicamento
        '7654482', // su documento
        'ana@example.com',
        '70012345',
        'p-ana',
        'u-ana',
        'exam-1',
        'mh-1',
        'doctor-1',
        '"version"',
      ]) {
        expect(text).not.toContain(hidden);
      }
    });

    it('le dice al modelo que lea sin interpretar ni recomendar, y que no cambia nada', async () => {
      const { note } = await data();

      expect(note).toContain('no lo interpretes');
      expect(note).toContain('ni recomiendes un tratamiento');
      expect(note).toContain('tú no cambias nada');
    });

    it.each([
      ['medical_history', ['medicalHistory', 'firstVisitReason']],
      ['hygiene', ['hygiene']],
      ['exam', ['clinicalExam']],
      ['diagnosis', ['initialDiagnosis']],
    ])('con section=%s trae solo esa parte', async (section, keys) => {
      const result = await data({ section }, WHATSAPP_LINKED);

      expect(
        Object.keys(result).toSorted((a, b) => a.localeCompare(b)),
      ).toEqual(['note', ...keys].toSorted((a, b) => a.localeCompare(b)));
    });

    it('lo que no se registró va en null, no inventado', async () => {
      patientsService.findInitialClinicalRecord.mockResolvedValue(EMPTY_RECORD);

      await expect(data({}, WHATSAPP_LINKED)).resolves.toEqual({
        note: expect.any(String) as string,
        medicalHistory: null,
        hygiene: null,
        clinicalExam: null,
        initialDiagnosis: null,
      });
    });

    it('"no sabe" es un valor de la ficha, y una frecuencia desconocida se muestra tal cual', async () => {
      const record = fullRecord();
      patientsService.findInitialClinicalRecord.mockResolvedValue({
        ...record,
        medicalHistory: medicalHistory({ anesthesiaReactions: null }),
        hygieneHabits: { ...record.hygieneHabits, brushingFrequency: 'rara' },
      });

      const result = await data({}, WHATSAPP_LINKED);

      expect(result.medicalHistory).toEqual({
        conditions: [],
        medications: [],
        anesthesiaReactions: 'no sabe',
      });
      expect(result.hygiene).toMatchObject({ brushingFrequency: 'rara' });
    });

    it('con muchos hallazgos o medicamentos muestra los primeros y dice el total', async () => {
      const record = fullRecord();
      const teeth = [
        11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28, 31, 32,
        33, 34, 35, 36, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 51, 52, 53, 54,
        55, 61, 62, 63, 64, 65,
      ];
      patientsService.findInitialClinicalRecord.mockResolvedValue({
        ...record,
        medicalHistory: medicalHistory({
          medications: Array.from({ length: 25 }, (_item, index) => ({
            id: `m-${index}`,
            drugName: `Medicamento ${index}`,
            dose: null,
            frequency: null,
            startedAt: null,
          })),
        }),
        initialDiagnosis: dentalExam(
          teeth.map((tooth) => ({ code: 'endodoncia', tooth })),
        ),
      });

      const result = (await data({}, WHATSAPP_LINKED)) as {
        medicalHistory: { medications: unknown[] };
        initialDiagnosis: { totalFindings: number; findings: unknown[] };
      };

      expect(result.medicalHistory.medications).toHaveLength(20);
      expect(result.initialDiagnosis.totalFindings).toBe(42);
      expect(result.initialDiagnosis.findings).toHaveLength(40);
    });
  });

  describe('el botón a su pantalla', () => {
    it('en la web deja el botón "Ver mis datos"', async () => {
      const result = (await tool().execute(
        patient,
        {},
        WEB_SESSION,
      )) as ToolOutputWithLinks;

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.links).toEqual([
        {
          label: 'Ver mis datos',
          url: 'http://localhost:4200/dashboard/mis-datos',
        },
      ]);
      expect(result.finalReply).toBeNull();
    });

    it('por WhatsApp no agrega botones: alargan el mensaje', async () => {
      const result = await tool().execute(patient, {}, WHATSAPP_LINKED);

      expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(result).not.toHaveProperty('buttons');
    });
  });

  describe('argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('acepta una parte conocida o ninguna', async () => {
      await expect(
        validator.validate(tool().argsDto, {}),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        validator.validate(tool().argsDto, { section: 'diagnosis' }),
      ).resolves.toMatchObject({ ok: true });
      await expect(
        validator.validate(tool().argsDto, { section: 'contact' }),
      ).resolves.toEqual({ ok: false, fields: ['section'] });
    });

    it.each(['patientId', 'userId', 'patient', 'name'])(
      'no acepta %s: el paciente es siempre el que pregunta',
      async (field) => {
        await expect(
          validator.validate(tool().argsDto, { [field]: 'otro' }),
        ).resolves.toEqual({ ok: false, fields: [field] });
      },
    );
  });
});
