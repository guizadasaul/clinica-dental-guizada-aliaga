import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory';
import { ChatActionsService } from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  CONDITIONS,
  medicalHistory,
} from '../../application/testing/clinical-fixtures';
import {
  doctorActor,
  patientRow,
} from '../../application/testing/doctor-fixtures';
import { InMemoryChatActionRepository } from '../../application/testing/in-memory-chat-action.repository';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
} from '../../application/testing/tool-contexts';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import type { ChatActionHandler } from '../../domain/ChatActionHandler';
import type { ChatActor } from '../../domain/ChatActor';
import type { ActionProposalAttachment } from '../../domain/ChatAttachment';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { medicalHistorySignature } from './clinical-views';
import { ProposeMedicalHistoryUpdateTool } from './doctor-medical-history.tools';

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

/** Diabetes con nota, metformina, embarazada y sin reacción a la anestesia. */
const HISTORY: MedicalHistory = medicalHistory({
  conditions: [{ code: 'diabetes', name: 'Diabetes', notes: 'Tipo 2' }],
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

describe('antecedentes médicos desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = {
    findAll: jest.fn(),
    findMedicalHistory: jest.fn(),
    upsertMedicalHistory: jest.fn(),
  };
  const conditions = { findCatalog: jest.fn(), findByCodes: jest.fn() };
  let repo: InMemoryChatActionRepository;
  let tool: ProposeMedicalHistoryUpdateTool;

  function cardOf(output: unknown): ActionProposalAttachment {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks)
      .attachments[0] as ActionProposalAttachment;
  }

  const propose = (args: Record<string, unknown>, context = WEB_SESSION) =>
    tool.execute(doctorActor, { patient: 'Ana Rojas', ...args }, context);

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = {
      ...originalEnv,
      CHAT_ACTIONS_ENABLED: 'true',
      CHAT_CLINICAL_ENABLED: 'true',
    };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    repo = new InMemoryChatActionRepository();
    const handlers: ChatActionHandler[] = CHAT_ACTION_KINDS.map((kind) => ({
      kind,
      execute: jest.fn(),
      manualLink: jest.fn(),
    }));
    tool = new ProposeMedicalHistoryUpdateTool(
      patientsService as unknown as PatientsService,
      conditions,
      new ChatActionsService(repo, handlers, new ChatAuditLogger()),
    );
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);
    patientsService.findMedicalHistory.mockResolvedValue(HISTORY);
    conditions.findCatalog.mockResolvedValue(CONDITIONS);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('es una propuesta y pide, además, la historia clínica encendida', () => {
    expect(isProposalTool(tool.name)).toBe(true);
    expect(toolFeatures(tool.name)).toEqual(['actions', 'clinical']);
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no propone ni lee nada, aunque la herramienta se ejecute', async () => {
      await expect(
        tool.execute(
          actor,
          { patient: 'Ana', addConditions: [{ condition: 'asma' }] },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(patientsService.findMedicalHistory).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('muestra solo lo que cambia y no guarda nada', async () => {
    const card = cardOf(
      await propose({
        addConditions: [{ condition: 'alergia', notes: 'Penicilina' }],
        addMedications: [{ drug: 'Losartán', dose: '50 mg' }],
      }),
    );

    expect(card.title).toBe('Cambio en sus antecedentes médicos');
    expect(card.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      { label: 'Se agrega', value: 'Alergias: Penicilina' },
      { label: 'Medicación que se agrega', value: 'Losartán · 50 mg' },
    ]);
    expect(card.confirmLabel).toBe('Guardar antecedentes');
    expect(card.note).toBe('Lo demás queda igual.');
    expect(patientsService.upsertMedicalHistory).not.toHaveBeenCalled();
  });

  it('guarda solo el cambio y la versión que leyó, nunca el conjunto entero', async () => {
    await propose({
      addConditions: [{ condition: 'Hipertensión' }],
      removeConditions: ['diabetes'],
      removeMedications: ['metformina'],
    });

    expect(repo.actions[0]).toMatchObject({
      kind: 'medical_history_update',
      patientId: 'p-ana',
      payload: {
        patientId: 'p-ana',
        expected: medicalHistorySignature(HISTORY),
        change: {
          addConditions: [{ code: 'hipertension' }],
          removeConditions: ['diabetes'],
          addMedications: [],
          removeMedications: ['Metformina'],
        },
      },
    });
    expect(repo.actions[0].summary.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      { label: 'Se agrega', value: 'Hipertensión' },
      { label: 'Se quita', value: 'Diabetes' },
      { label: 'Medicación que se quita', value: 'Metformina' },
    ]);
    expect(repo.actions[0].summary.doneMessage).toBe(
      'Antecedentes actualizados: Ana Rojas',
    );
  });

  it('sin antecedentes cargados, avisa que se crean con esto', async () => {
    patientsService.findMedicalHistory.mockResolvedValue(null);

    const card = cardOf(
      await propose({ addConditions: [{ condition: 'asma' }] }),
    );

    expect(card.note).toBe(
      'Todavía no tenía antecedentes cargados: se crean con esto.',
    );
    expect(repo.actions[0].payload).toMatchObject({ expected: 'none' });
  });

  describe('antecedentes del catálogo', () => {
    it('uno que no está en el catálogo no deja tarjeta: devuelve el catálogo', async () => {
      await expect(
        propose({ addConditions: [{ condition: 'migraña' }] }),
      ).resolves.toEqual({
        error: 'condition_not_in_catalog',
        asked: 'migraña',
        catalog: CONDITIONS.map((item) => item.name),
        note: expect.stringContaining('addOtherDiseases') as unknown,
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('un nombre que abarca varios no elige: devuelve los candidatos', async () => {
      await expect(
        propose({ addConditions: [{ condition: 'problemas' }] }),
      ).resolves.toMatchObject({
        error: 'ambiguous_condition',
        catalog: ['Problemas renales', 'Problemas cardíacos'],
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('uno que ya tiene igual no es un cambio', async () => {
      await expect(
        propose({ addConditions: [{ condition: 'diabetes' }] }),
      ).resolves.toMatchObject({ error: 'nothing_to_change' });
      expect(repo.actions).toHaveLength(0);
    });

    it('uno que ya tiene, con otra nota, cambia la nota', async () => {
      const card = cardOf(
        await propose({
          addConditions: [{ condition: 'diabetes', notes: 'Tipo 1' }],
        }),
      );

      expect(card.lines[1]).toEqual({
        label: 'Se agrega',
        value: 'Diabetes: Tipo 1',
      });
    });

    it('quitar uno que no tiene no deja tarjeta: dice cuáles tiene', async () => {
      await expect(propose({ removeConditions: ['asma'] })).resolves.toEqual({
        error: 'condition_not_recorded',
        asked: 'asma',
        recorded: ['Diabetes'],
        note: expect.stringContaining('recorded') as unknown,
      });
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('medicación', () => {
    it('el que ya toma, con otra dosis, conserva el nombre guardado y la frecuencia', async () => {
      const card = cardOf(
        await propose({
          addMedications: [{ drug: 'metformina', dose: '500 mg' }],
        }),
      );

      expect(card.lines[1]).toEqual({
        label: 'Medicación que se agrega',
        value: 'Metformina · 500 mg · cada 12 h',
      });
      expect(repo.actions[0].payload).toMatchObject({
        change: {
          addMedications: [
            { drugName: 'Metformina', dose: '500 mg', frequency: 'cada 12 h' },
          ],
        },
      });
    });

    it('el que ya toma igual no es un cambio', async () => {
      await expect(
        propose({ addMedications: [{ drug: 'Metformina', dose: '850 mg' }] }),
      ).resolves.toMatchObject({ error: 'nothing_to_change' });
    });

    it('quitar uno que no toma no deja tarjeta: dice cuáles toma', async () => {
      await expect(
        propose({ removeMedications: ['aspirina'] }),
      ).resolves.toEqual({
        error: 'medication_not_recorded',
        asked: 'aspirina',
        recorded: ['Metformina'],
        note: expect.stringContaining('recorded') as unknown,
      });
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('otras enfermedades', () => {
    it('lo dictado se suma a lo que había', async () => {
      const card = cardOf(await propose({ addOtherDiseases: 'Gastritis' }));

      expect(card.lines[1]).toEqual({
        label: 'Otras enfermedades (se suma)',
        value: 'Gastritis',
      });
      expect(repo.actions[0].payload).toMatchObject({
        change: { addOtherDiseases: 'Gastritis' },
      });
    });

    it('si junto con lo que hay no entra en el campo, no deja tarjeta', async () => {
      patientsService.findMedicalHistory.mockResolvedValue(
        medicalHistory({ otherDiseases: 'x'.repeat(995) }),
      );

      await expect(
        propose({ addOtherDiseases: 'Gastritis' }),
      ).resolves.toMatchObject({ error: 'other_diseases_too_long' });
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('reacción a la anestesia', () => {
    it('muestra de qué a qué cambia', async () => {
      const card = cardOf(await propose({ anesthesiaReactions: 'yes' }));

      expect(card.lines[1]).toEqual({
        label: 'Reacción a la anestesia',
        value: 'No → Sí',
      });
      expect(repo.actions[0].payload).toMatchObject({
        change: { anesthesiaReactions: 'yes' },
      });
    });

    it('lo mismo que ya dice la ficha no es un cambio', async () => {
      await expect(
        propose({ anesthesiaReactions: 'no' }),
      ).resolves.toMatchObject({ error: 'nothing_to_change' });
    });

    it('sin antecedentes previos se muestra el valor solo', async () => {
      patientsService.findMedicalHistory.mockResolvedValue(null);

      const card = cardOf(await propose({ anesthesiaReactions: 'unknown' }));

      expect(card.lines[1]).toEqual({
        label: 'Reacción a la anestesia',
        value: 'No sabe',
      });
    });
  });

  describe('embarazo', () => {
    it('una fecha nueva de última menstruación', async () => {
      const card = cardOf(await propose({ lastPeriodDate: '2026-11-05' }));

      expect(card.lines[1]).toEqual({
        label: 'Embarazo',
        value: 'última menstruación el 2026-11-05',
      });
      expect(repo.actions[0].payload).toMatchObject({
        change: { lastPeriodDate: '2026-11-05' },
      });
    });

    it('«ya no está embarazada» quita la fecha', async () => {
      const card = cardOf(await propose({ notPregnant: true }));

      expect(card.lines[1]).toEqual({
        label: 'Embarazo',
        value: 'ya no: se quita la fecha',
      });
      expect(repo.actions[0].payload).toMatchObject({
        change: { notPregnant: true },
      });
    });

    it.each<[string, Record<string, unknown>]>([
      ['la misma fecha que ya tiene', { lastPeriodDate: '2026-10-01' }],
    ])('%s no es un cambio', async (_what, args) => {
      await expect(propose(args)).resolves.toMatchObject({
        error: 'nothing_to_change',
      });
    });

    it('«ya no» cuando no había fecha no es un cambio', async () => {
      patientsService.findMedicalHistory.mockResolvedValue(medicalHistory());

      await expect(propose({ notPregnant: true })).resolves.toMatchObject({
        error: 'nothing_to_change',
      });
    });

    it('fecha y «ya no» juntos no dejan tarjeta, ni leen la ficha', async () => {
      await expect(
        propose({ lastPeriodDate: '2026-11-05', notPregnant: true }),
      ).resolves.toMatchObject({ error: 'invalid_pregnancy' });
      expect(patientsService.findMedicalHistory).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('sin decir qué cambiar no deja tarjeta', async () => {
    await expect(propose({})).resolves.toMatchObject({
      error: 'nothing_to_change',
    });
    expect(repo.actions).toHaveLength(0);
  });

  it('por WhatsApp no deja ninguna propuesta', async () => {
    const output = await propose(
      { addConditions: [{ condition: 'asma' }] },
      WHATSAPP_LINKED,
    );

    expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
    expect(repo.actions).toHaveLength(0);
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);

    it('el paciente por nombre y cada cambio por su nombre', async () => {
      await expect(
        validate({
          patient: 'Ana Rojas',
          addConditions: [{ condition: 'alergias', notes: 'Penicilina' }],
          removeConditions: ['asma'],
          addMedications: [{ drug: 'Losartán', dose: '50 mg' }],
          removeMedications: ['Metformina'],
          addOtherDiseases: 'Gastritis',
          anesthesiaReactions: 'unknown',
          lastPeriodDate: '2026-11-05',
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it.each<[string, Record<string, unknown>, string]>([
      [
        'un id de paciente',
        { patient: 'Ana', patientId: 'p-ana' },
        'patientId',
      ],
      [
        'un código de antecedente en lugar del nombre',
        { patient: 'Ana', addConditions: [{ code: 'asma' }] },
        'addConditions',
      ],
      [
        'HTML en la nota de un antecedente',
        {
          patient: 'Ana',
          addConditions: [{ condition: 'asma', notes: '<img src=x>' }],
        },
        'addConditions',
      ],
      [
        'HTML en el nombre de un medicamento',
        { patient: 'Ana', addMedications: [{ drug: '<b>Aspirina</b>' }] },
        'addMedications',
      ],
      [
        'HTML en otras enfermedades',
        { patient: 'Ana', addOtherDiseases: '<script>x</script>' },
        'addOtherDiseases',
      ],
      [
        'reescribir otras enfermedades enteras',
        { patient: 'Ana', otherDiseases: 'Nada' },
        'otherDiseases',
      ],
      [
        'un valor de anestesia que no existe',
        { patient: 'Ana', anesthesiaReactions: 'maybe' },
        'anesthesiaReactions',
      ],
      [
        'una fecha mal escrita',
        { patient: 'Ana', lastPeriodDate: '05/11/2026' },
        'lastPeriodDate',
      ],
      [
        'una fecha en el futuro',
        { patient: 'Ana', lastPeriodDate: '2999-01-01' },
        'lastPeriodDate',
      ],
      [
        'una lista vacía',
        { patient: 'Ana', removeConditions: [] },
        'removeConditions',
      ],
      [
        'más antecedentes que los del catálogo',
        {
          patient: 'Ana',
          removeConditions: Array.from({ length: 13 }, () => 'asma'),
        },
        'removeConditions',
      ],
    ])('rechaza %s', async (_what, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
