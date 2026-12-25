import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { PatientsService } from '../../../patients/application/patients.service';
import { ClinicalExam } from '../../../patients/domain/ClinicalExam';
import { HygieneHabits } from '../../../patients/domain/HygieneHabits';
import type { XraysService } from '../../../xrays/application/xrays.service';
import type { Xray } from '../../../xrays/domain/Xray';
import {
  dentalExam,
  medicalHistory,
  patientRecord,
} from '../../application/testing/clinical-fixtures';
import {
  doctorActor,
  patientRow,
} from '../../application/testing/doctor-fixtures';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { GetPatientClinicalRecordTool } from './doctor-clinical.tools';

const NOT_DOCTORS: [string, ChatActor][] = [
  ['un visitante', { kind: 'anonymous' }],
  [
    'un paciente',
    { kind: 'user', userId: 'u-1', role: UserRole.PATIENT, patientId: 'p-1' },
  ],
  [
    'el administrador',
    { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
  ],
];

function xray(overrides: Partial<Xray> = {}): Xray {
  return {
    id: 'x-1',
    patientId: 'p-ana',
    fileName: 'panoramica-ana-rojas.jpg',
    contentType: 'image/jpeg',
    sizeBytes: 1000,
    hasThumbnail: true,
    takenDate: new Date('2026-11-20T00:00:00Z'),
    toothNumbers: [16, 17],
    notes: null,
    createdAt: new Date('2026-11-20T15:00:00Z'),
    uploadedAt: new Date('2026-11-20T15:00:00Z'),
    ...overrides,
  };
}

describe('historia clínica de un paciente en el asistente del doctor', () => {
  const patientsService = {
    findAll: jest.fn(),
    findOneWithUser: jest.fn(),
    findMedicalHistory: jest.fn(),
    findCurrentDentalExam: jest.fn(),
    findLatestClinicalExam: jest.fn(),
    findHygieneHabits: jest.fn(),
  };
  const xraysService = { findInventory: jest.fn() };
  const tool = new GetPatientClinicalRecordTool(
    patientsService as unknown as PatientsService,
    xraysService as unknown as XraysService,
  );

  const CLINICAL_READS = [
    patientsService.findOneWithUser,
    patientsService.findMedicalHistory,
    patientsService.findCurrentDentalExam,
    patientsService.findLatestClinicalExam,
    patientsService.findHygieneHabits,
    xraysService.findInventory,
  ];

  function dataOf(output: unknown): Record<string, unknown> {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks).data as Record<string, unknown>;
  }

  const ask = (args: Record<string, unknown> = {}, context = WEB_SESSION) =>
    tool.execute(doctorActor, { patient: 'Ana Rojas', ...args }, context);

  beforeEach(() => {
    jest.clearAllMocks();
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);
    patientsService.findOneWithUser.mockResolvedValue(patientRecord());
    patientsService.findMedicalHistory.mockResolvedValue(null);
    patientsService.findCurrentDentalExam.mockResolvedValue(null);
    patientsService.findLatestClinicalExam.mockResolvedValue(null);
    patientsService.findHygieneHabits.mockResolvedValue(null);
    xraysService.findInventory.mockResolvedValue({
      enabled: true,
      xrays: [],
      requests: [],
    });
  });

  it('pide la historia clínica encendida y no es una propuesta: solo lee', () => {
    expect(toolFeatures(tool.name)).toEqual(['clinical']);
    expect(isProposalTool(tool.name)).toBe(false);
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no lee nada, aunque la herramienta se ejecute', async () => {
      await expect(
        tool.execute(actor, { patient: 'Ana Rojas' }, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      for (const read of CLINICAL_READS) {
        expect(read).not.toHaveBeenCalled();
      }
    });
  });

  it('con solo el número del perfil no lee nada, aunque la herramienta se ejecute', async () => {
    await expect(ask({}, WHATSAPP_PHONE)).resolves.toEqual({
      error: 'not_allowed',
    });

    for (const read of CLINICAL_READS) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  it('una ficha sin nada cargado lo dice con null, sin inventar', async () => {
    expect(dataOf(await ask())).toMatchObject({
      name: 'Ana Rojas',
      medicalHistory: null,
      diagnosis: null,
      clinicalExam: null,
      hygiene: null,
      xrays: { total: 0, latest: [], requestedAndMissing: [] },
    });
  });

  it('sin pedir una parte trae lo clínico y nunca el contacto', async () => {
    const data = dataOf(await ask());

    expect(Object.keys(data)).toEqual(
      expect.arrayContaining([
        'medicalHistory',
        'diagnosis',
        'clinicalExam',
        'hygiene',
        'xrays',
      ]),
    );
    expect(data).not.toHaveProperty('contact');
    expect(JSON.stringify(data)).not.toContain('70012345');
    expect(JSON.stringify(data)).not.toContain('ana@example.com');
  });

  it('los antecedentes: cada dato como está en la ficha', async () => {
    patientsService.findMedicalHistory.mockResolvedValue(
      medicalHistory({
        conditions: [
          { code: 'alergias', name: 'Alergias', notes: 'Penicilina' },
          { code: 'asma', name: 'Asma', notes: null },
        ],
        otherDiseases: 'Migraña',
        gestationLmpDate: new Date('2026-10-01T00:00:00Z'),
        gestationTrimester: 1,
        anesthesiaReactions: true,
        medications: [
          {
            id: 'm-1',
            drugName: 'Salbutamol',
            dose: '100 mcg',
            frequency: null,
            startedAt: new Date('2025-01-15T00:00:00Z'),
          },
        ],
      }),
    );
    patientsService.findOneWithUser.mockResolvedValue(
      patientRecord({
        consultationReason: 'Dolor de muela',
        familyHistory: 'Madre diabética',
        lastDentistVisit: new Date('2025-06-01T00:00:00Z'),
        lastVisitTreatment: 'Limpieza',
      }),
    );

    expect(dataOf(await ask({ section: 'medical_history' }))).toMatchObject({
      name: 'Ana Rojas',
      medicalHistory: {
        conditions: [
          { name: 'Alergias', notes: 'Penicilina' },
          { name: 'Asma' },
        ],
        otherDiseases: 'Migraña',
        anesthesiaReactions: 'sí',
        pregnancy: { lastPeriod: '2026-10-01', trimester: 1 },
        medications: [
          { drug: 'Salbutamol', dose: '100 mcg', since: '2025-01-15' },
        ],
        updated: '2026-12-01',
      },
      firstVisit: {
        consultationReason: 'Dolor de muela',
        familyHistory: 'Madre diabética',
        lastDentistVisit: '2025-06-01',
        lastVisitTreatment: 'Limpieza',
      },
    });
  });

  it.each([
    [true, 'sí'],
    [false, 'no'],
    [null, 'no sabe'],
  ])(
    'la reacción a la anestesia %p se dice «%s»',
    async (anesthesiaReactions, said) => {
      patientsService.findMedicalHistory.mockResolvedValue(
        medicalHistory({ anesthesiaReactions }),
      );

      const data = dataOf(await ask({ section: 'medical_history' }));

      expect(data['medicalHistory']).toMatchObject({
        anesthesiaReactions: said,
      });
      expect(data['medicalHistory']).not.toHaveProperty('pregnancy');
    },
  );

  it('el diagnóstico vigente: por pieza, con los generales al final y las piezas agrupadas', async () => {
    patientsService.findCurrentDentalExam.mockResolvedValue(
      dentalExam(
        [
          { code: 'lesion_lengua', description: 'Borde derecho' },
          { code: 'gingivitis', tooth: 32, group: 'g-1' },
          { code: 'gingivitis', tooth: 31, group: 'g-1' },
          {
            code: 'caries_segundo_grado',
            tooth: 16,
            modifier: 'clase_ii',
            xray: true,
            notes: 'Controlar',
          },
        ],
        { version: 3, changeReason: 'Se sumó la caries' },
      ),
    );

    expect(dataOf(await ask({ section: 'diagnosis' }))['diagnosis']).toEqual({
      date: '2026-12-01',
      version: 3,
      recordedBy: 'Dra. Lucía Mamani',
      changeReason: 'Se sumó la caries',
      totalFindings: 3,
      findings: [
        {
          diagnosis: 'Caries de segundo grado',
          teeth: 'pieza 16',
          modifier: 'clase II',
          notes: 'Controlar',
          xrayRequested: true,
        },
        { diagnosis: 'Gingivitis', teeth: 'piezas 31, 32' },
        { diagnosis: 'Lesión de lengua', description: 'Borde derecho' },
      ],
    });
  });

  it('un diagnóstico muy largo dice cuántos hallazgos son y muestra los primeros', async () => {
    const teeth = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26];
    const more = [27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44];
    const rest = [45, 46, 47, 48, 51, 52, 53, 54, 55, 61, 62, 63, 64, 65];
    patientsService.findCurrentDentalExam.mockResolvedValue(
      dentalExam(
        [...teeth, ...more, ...rest].map((tooth) => ({
          code: 'endodoncia',
          tooth,
        })),
      ),
    );

    const diagnosis = dataOf(await ask({ section: 'diagnosis' }))[
      'diagnosis'
    ] as { totalFindings: number; findings: unknown[] };

    expect(diagnosis.totalFindings).toBe(42);
    expect(diagnosis.findings).toHaveLength(40);
  });

  it('el examen clínico y los hábitos de higiene', async () => {
    const at = new Date('2026-12-01T15:00:00Z');
    patientsService.findLatestClinicalExam.mockResolvedValue(
      new ClinicalExam(
        'ce-1',
        'p-ana',
        true,
        false,
        true,
        false,
        'Clase I',
        new Date('2026-11-30T00:00:00Z'),
        at,
      ),
    );
    patientsService.findHygieneHabits.mockResolvedValue(
      new HygieneHabits(
        'h-1',
        'p-ana',
        true,
        'twice_daily',
        false,
        false,
        true,
        false,
        at,
      ),
    );

    expect(dataOf(await ask({ section: 'exam' }))).toMatchObject({
      clinicalExam: {
        date: '2026-11-30',
        tartar: true,
        saburra: false,
        bacterialPlaque: true,
        halitosis: false,
        occlusion: 'Clase I',
      },
      hygiene: {
        usesToothbrush: true,
        brushingFrequency: '2 veces al día',
        usesDentalFloss: false,
        usesToothpick: false,
        brushesTongue: true,
        usesMouthwash: false,
      },
    });
  });

  describe('radiografías', () => {
    it('cuántas hay y de cuándo, sin el archivo ni ningún enlace', async () => {
      xraysService.findInventory.mockResolvedValue({
        enabled: true,
        xrays: [
          xray({ notes: 'Panorámica' }),
          xray({ id: 'x-2', toothNumbers: [] }),
        ],
        requests: [
          {
            requestedAt: new Date('2026-12-10T15:00:00Z'),
            toothNumbers: [36],
          },
        ],
      });

      const data = dataOf(await ask({ section: 'xrays' }));

      expect(data['xrays']).toEqual({
        total: 2,
        latest: [
          { taken: '2026-11-20', teeth: 'piezas 16, 17', notes: 'Panorámica' },
          { taken: '2026-11-20', teeth: 'sin pieza indicada' },
        ],
        requestedAndMissing: [{ requested: '2026-12-10', teeth: 'pieza 36' }],
        note: expect.stringContaining('se ven en su ficha') as unknown,
      });
      const text = JSON.stringify(data);
      expect(text).not.toContain('panoramica-ana-rojas');
      expect(text).not.toContain('http');
      expect(text).not.toContain('x-1');
    });

    it('con muchas, cuenta las que hay y muestra las últimas diez', async () => {
      xraysService.findInventory.mockResolvedValue({
        enabled: true,
        xrays: Array.from({ length: 14 }, (_, index) =>
          xray({ id: `x-${index}` }),
        ),
        requests: [],
      });

      const xrays = dataOf(await ask({ section: 'xrays' }))['xrays'] as {
        total: number;
        latest: unknown[];
      };

      expect(xrays.total).toBe(14);
      expect(xrays.latest).toHaveLength(10);
    });

    it('si el almacenamiento no está configurado, dice que no están disponibles', async () => {
      xraysService.findInventory.mockResolvedValue({
        enabled: false,
        xrays: [],
        requests: [],
      });

      expect(dataOf(await ask({ section: 'xrays' }))['xrays']).toEqual({
        available: false,
      });
    });
  });

  describe('el contacto, solo si se pide', () => {
    it('trae teléfono, correo y dirección, y del documento solo el final', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({
          hasAccount: true,
          address: 'Av. Blanco Galindo 123',
          zona: 'Cala Cala',
          ciudad: 'Cochabamba',
          emergencyFirstName: 'Luis',
          emergencyLastName: 'Rojas',
          emergencyPhone: '+59170099999',
          emergencyRelationship: 'Hermano',
        }),
      );

      const data = dataOf(await ask({ section: 'contact' }));

      expect(data).toEqual({
        name: 'Ana Rojas',
        contact: {
          phone: '+59170012345',
          email: 'ana@example.com',
          hasAccount: true,
          documentEnding: '482',
          address: 'Av. Blanco Galindo 123',
          zona: 'Cala Cala',
          ciudad: 'Cochabamba',
          emergencyContact: {
            name: 'Luis Rojas',
            phone: '+59170099999',
            relationship: 'Hermano',
          },
        },
        buttons: ['Abrir la ficha', 'Abrir su diagnóstico'],
        buttonsNote: expect.any(String) as unknown,
      });
      expect(JSON.stringify(data)).not.toContain('7654482');
      expect(patientsService.findMedicalHistory).not.toHaveBeenCalled();
      expect(patientsService.findCurrentDentalExam).not.toHaveBeenCalled();
    });

    it('sin documento ni contacto de emergencia, no los inventa', async () => {
      patientsService.findOneWithUser.mockResolvedValue(
        patientRecord({ dni: null, phone: null, email: null }),
      );

      expect(dataOf(await ask({ section: 'contact' }))['contact']).toEqual({
        phone: null,
        email: null,
        hasAccount: false,
      });
    });
  });

  it('en el panel deja los botones a su ficha y a su diagnóstico', async () => {
    const output = (await ask()) as ToolOutputWithLinks;

    expect(output.links.map((link) => link.url)).toEqual([
      expect.stringContaining('/dashboard/pacientes/p-ana'),
      expect.stringContaining('/dashboard/pacientes/p-ana/diagnostico'),
    ]);
    expect(output.attachments).toEqual([]);
  });

  it('por WhatsApp con el número vinculado la lee igual, sin botones', async () => {
    const output = await ask({ section: 'diagnosis' }, WHATSAPP_LINKED);

    expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
    expect(output).toEqual({ name: 'Ana Rojas', diagnosis: null });
  });

  it('si varios pacientes coinciden no lee la historia de ninguno', async () => {
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
      patientRow({ id: 'p-ana2', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);

    await ask();

    for (const read of CLINICAL_READS) {
      expect(read).not.toHaveBeenCalled();
    }
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);

    it('el paciente por nombre y, si quiere, una parte', async () => {
      await expect(
        validate({ patient: 'Ana Rojas', section: 'contact' }),
      ).resolves.toMatchObject({ ok: true });
      await expect(validate({ patient: 'Ana Rojas' })).resolves.toMatchObject({
        ok: true,
      });
    });

    it.each<[string, Record<string, unknown>, string]>([
      [
        'un id de paciente',
        { patient: 'Ana', patientId: 'p-ana' },
        'patientId',
      ],
      [
        'una parte que no existe',
        { patient: 'Ana', section: 'all' },
        'section',
      ],
      ['un nombre de una letra', { patient: 'A' }, 'patient'],
      ['sin paciente', {}, 'patient'],
    ])('rechaza %s', async (_what, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
