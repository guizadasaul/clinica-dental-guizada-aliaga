import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { IDiagnosisRepository } from '../../../diagnoses/domain/DiagnosisRepository';
import type { PatientsService } from '../../../patients/application/patients.service';
import { ChatActionsService } from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  dentalExam,
  DIAGNOSIS_CATALOG,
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
import { groupFindings } from './clinical-views';
import {
  findingText,
  ProposeDiagnosisUpdateTool,
} from './doctor-diagnosis.tools';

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

/** Caries en la 16 (con descripción y nota) y gingivitis en 31-32-33. */
const EXAM = dentalExam(
  [
    {
      code: 'caries_segundo_grado',
      tooth: 16,
      modifier: 'clase_ii',
      description: 'Cara oclusal',
      notes: 'Controlar',
    },
    { code: 'gingivitis', tooth: 31, group: 'g-1' },
    { code: 'gingivitis', tooth: 32, group: 'g-1' },
    { code: 'gingivitis', tooth: 33, group: 'g-1' },
  ],
  { id: 'exam-7', version: 2 },
);

const CARIES_16 = {
  diagnosisCode: 'caries_segundo_grado',
  toothNumbers: [16],
  modifierValue: 'clase_ii',
  description: 'Cara oclusal',
  xrayRequested: false,
  notes: 'Controlar',
};
const GINGIVITIS = {
  diagnosisCode: 'gingivitis',
  toothNumbers: [31, 32, 33],
  xrayRequested: false,
};

describe('diagnóstico desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = {
    findAll: jest.fn(),
    findCurrentDentalExam: jest.fn(),
    createDentalExam: jest.fn(),
  };
  const diagnoses = { findCatalog: jest.fn() };
  let repo: InMemoryChatActionRepository;
  let tool: ProposeDiagnosisUpdateTool;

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
    tool = new ProposeDiagnosisUpdateTool(
      patientsService as unknown as PatientsService,
      diagnoses as unknown as IDiagnosisRepository,
      new ChatActionsService(repo, handlers, new ChatAuditLogger()),
    );
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);
    patientsService.findCurrentDentalExam.mockResolvedValue(EXAM);
    diagnoses.findCatalog.mockResolvedValue(DIAGNOSIS_CATALOG);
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
          { patient: 'Ana', add: [{ diagnosis: 'endodoncia', teeth: [21] }] },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(patientsService.findCurrentDentalExam).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('«Caries de segundo grado · clase II · pieza 16»: así se lee un hallazgo', () => {
    const [caries, gingivitis] = groupFindings(EXAM.findings);

    expect(findingText({ ...caries, xrayRequested: true })).toBe(
      'Caries de segundo grado · clase II · pieza 16 · Cara oclusal · con radiografía pedida',
    );
    expect(findingText(gingivitis)).toBe('Gingivitis · piezas 31, 32, 33');
  });

  it('sumar un hallazgo: la tarjeta muestra solo el cambio y no guarda nada', async () => {
    const card = cardOf(
      await propose({
        add: [{ diagnosis: 'endodoncia', teeth: [21], xray: true }],
      }),
    );

    expect(card.title).toBe('Cambio en su diagnóstico');
    expect(card.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      {
        label: 'Se agrega',
        value: 'Endodoncia · pieza 21 · con radiografía pedida',
      },
      {
        label: 'Motivo',
        value: 'Desde el asistente: se agrega Endodoncia · pieza 21',
      },
    ]);
    expect(card.confirmLabel).toBe('Guardar diagnóstico');
    expect(card.note).toBe(
      'Se guarda como una corrección: la versión anterior queda en el historial. Lo demás queda igual.',
    );
    expect(patientsService.createDentalExam).not.toHaveBeenCalled();
  });

  it('guarda la versión nueva entera, con lo que ya tenía, y la versión que leyó', async () => {
    await propose({
      add: [{ diagnosis: 'endodoncia', teeth: [21] }],
      reason: 'Control de diciembre',
    });

    expect(repo.actions[0]).toMatchObject({
      kind: 'diagnosis_update',
      patientId: 'p-ana',
      payload: {
        patientId: 'p-ana',
        expectedExamId: 'exam-7',
        changeReason: 'Control de diciembre',
        findings: [
          CARIES_16,
          GINGIVITIS,
          {
            diagnosisCode: 'endodoncia',
            toothNumbers: [21],
            xrayRequested: false,
          },
        ],
      },
    });
    expect(repo.actions[0].summary.doneMessage).toBe(
      'Diagnóstico actualizado: Ana Rojas',
    );
    expect(repo.actions[0].summary.lines.at(-1)).toEqual({
      label: 'Motivo',
      value: 'Control de diciembre',
    });
  });

  it('el primer diagnóstico no lleva motivo ni versión anterior', async () => {
    patientsService.findCurrentDentalExam.mockResolvedValue(null);

    const card = cardOf(
      await propose({
        add: [
          { diagnosis: 'caries de segundo grado', teeth: [16], modifier: '2' },
        ],
      }),
    );

    expect(card.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      {
        label: 'Se agrega',
        value: 'Caries de segundo grado · clase II · pieza 16',
      },
    ]);
    expect(card.note).toBe('Es su primer diagnóstico.');
    expect(repo.actions[0].payload).toEqual({
      patientId: 'p-ana',
      expectedExamId: null,
      findings: [
        {
          diagnosisCode: 'caries_segundo_grado',
          toothNumbers: [16],
          modifierValue: 'clase_ii',
          xrayRequested: false,
        },
      ],
    });
  });

  it('cambiar la clase de una caries reemplaza a la que estaba, sin duplicarla', async () => {
    const card = cardOf(
      await propose({
        add: [
          {
            diagnosis: 'caries de segundo grado',
            teeth: [16],
            modifier: 'clase III',
          },
        ],
      }),
    );

    expect(card.lines.slice(1, 3)).toEqual([
      {
        label: 'Se agrega',
        value: 'Caries de segundo grado · clase III · pieza 16 · Cara oclusal',
      },
      {
        label: 'Reemplaza a',
        value: 'Caries de segundo grado · clase II · pieza 16',
      },
    ]);
    expect(repo.actions[0].payload).toMatchObject({
      findings: [GINGIVITIS, { ...CARIES_16, modifierValue: 'clase_iii' }],
    });
  });

  it('quitar un hallazgo deja los demás', async () => {
    const card = cardOf(await propose({ remove: [{ diagnosis: 'caries' }] }));

    expect(card.lines.slice(1)).toEqual([
      {
        label: 'Se quita',
        value: 'Caries de segundo grado · clase II · pieza 16',
      },
      {
        label: 'Motivo',
        value:
          'Desde el asistente: se quita Caries de segundo grado · clase II · pieza 16',
      },
    ]);
    expect(repo.actions[0].payload).toMatchObject({ findings: [GINGIVITIS] });
  });

  it('quitar una pieza de un hallazgo de varias lo deja con las otras', async () => {
    await propose({ remove: [{ diagnosis: 'gingivitis', teeth: [32] }] });

    expect(repo.actions[0].payload).toMatchObject({
      findings: [CARIES_16, { ...GINGIVITIS, toothNumbers: [31, 33] }],
    });
    expect(repo.actions[0].summary.lines[1]).toEqual({
      label: 'Se quita',
      value: 'Gingivitis · pieza 32',
    });
  });

  it('quitar el último hallazgo deja un diagnóstico sin hallazgos', async () => {
    await propose({
      remove: [{ diagnosis: 'caries' }, { diagnosis: 'gingivitis' }],
    });

    expect(repo.actions[0].payload).toMatchObject({ findings: [] });
  });

  it('un motivo generado muy largo se corta al tope del campo', async () => {
    await propose({
      add: [11, 12, 13, 14, 15, 17, 18, 21, 22, 23, 24, 25, 26, 27, 28].map(
        (tooth) => ({
          diagnosis: 'endodoncia con pigmentación',
          teeth: [tooth],
        }),
      ),
    });

    const { changeReason } = repo.actions[0].payload as {
      changeReason: string;
    };
    expect(changeReason).toHaveLength(500);
    expect(changeReason.endsWith('…')).toBe(true);
  });

  describe('lo que no deja tarjeta', () => {
    it.each<[string, Record<string, unknown>, Record<string, unknown>]>([
      [
        'un diagnóstico que no está en el catálogo',
        { add: [{ diagnosis: 'bruxismo', teeth: [16] }] },
        { error: 'diagnosis_not_found' },
      ],
      [
        'un nombre que abarca varios diagnósticos',
        { add: [{ diagnosis: 'caries', teeth: [26], modifier: 'I' }] },
        {
          ambiguousDiagnosis: true,
          candidates: ['Caries de primer grado', 'Caries de segundo grado'],
        },
      ],
      [
        'una caries sin clase de Black',
        { add: [{ diagnosis: 'caries de segundo grado', teeth: [26] }] },
        { error: 'modifier_required' },
      ],
      [
        'un hallazgo de pieza sin pieza',
        { add: [{ diagnosis: 'endodoncia' }] },
        { error: 'teeth_required' },
      ],
      [
        'un hallazgo general con pieza',
        { add: [{ diagnosis: 'lesión de lengua', teeth: [16] }] },
        { error: 'teeth_not_allowed' },
      ],
      [
        'quitar algo que no está en su diagnóstico',
        { remove: [{ diagnosis: 'endodoncia' }] },
        { error: 'finding_not_found' },
      ],
      [
        'sumar lo que ya tiene exactamente igual',
        {
          add: [
            {
              diagnosis: 'caries de segundo grado',
              teeth: [16],
              modifier: 'clase II',
            },
          ],
        },
        { error: 'nothing_to_change' },
      ],
      ['no decir qué cambiar', {}, { error: 'nothing_to_change' }],
    ])('%s', async (_what, args, expected) => {
      await expect(propose(args)).resolves.toMatchObject(expected);
      expect(repo.actions).toHaveLength(0);
    });

    it('un diagnóstico que quedaría con más hallazgos que el tope del panel', async () => {
      const upper = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 26];
      const lower = [27, 28, 31, 32, 33, 34, 35, 36, 37, 38, 41, 42, 43, 44];
      const rest = [45, 46, 47, 48, 51, 52, 53, 54, 55, 61, 62, 63, 64, 65];
      const teeth = [...upper, ...lower, ...rest, 71, 72, 73, 74, 75, 81, 82];
      patientsService.findCurrentDentalExam.mockResolvedValue(
        dentalExam([
          ...teeth.map((tooth) => ({ code: 'endodoncia', tooth })),
          ...teeth.map((tooth) => ({
            code: 'endodoncia_pigmentacion',
            tooth,
          })),
          { code: 'movilidad_dental', tooth: 11, modifier: 'grado_i' },
          { code: 'movilidad_dental', tooth: 12, modifier: 'grado_i' },
        ]),
      );

      await expect(
        propose({
          add: [{ diagnosis: 'movilidad', teeth: [13], modifier: 'I' }],
        }),
      ).resolves.toMatchObject({ error: 'too_many_findings' });
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('por WhatsApp no deja ninguna propuesta', async () => {
    const output = await propose(
      { add: [{ diagnosis: 'endodoncia', teeth: [21] }] },
      WHATSAPP_LINKED,
    );

    expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
    expect(repo.actions).toHaveLength(0);
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);

    it('el paciente por nombre y los hallazgos por el nombre del diagnóstico', async () => {
      await expect(
        validate({
          patient: 'Ana Rojas',
          add: [
            {
              diagnosis: 'caries de segundo grado',
              teeth: [16],
              modifier: 'clase II',
              description: 'Cara oclusal',
              xray: true,
            },
          ],
          remove: [{ diagnosis: 'gingivitis', teeth: [31] }],
          reason: 'Control de diciembre',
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
        'un código de diagnóstico en lugar del nombre',
        { patient: 'Ana', add: [{ diagnosisCode: 'endodoncia', teeth: [21] }] },
        'add',
      ],
      [
        'una pieza que no existe',
        { patient: 'Ana', add: [{ diagnosis: 'endodoncia', teeth: [99] }] },
        'add',
      ],
      [
        'la misma pieza dos veces',
        { patient: 'Ana', add: [{ diagnosis: 'gingivitis', teeth: [31, 31] }] },
        'add',
      ],
      [
        'HTML en la descripción',
        {
          patient: 'Ana',
          add: [
            { diagnosis: 'endodoncia', teeth: [21], description: '<b>x</b>' },
          ],
        },
        'add',
      ],
      [
        'HTML en el motivo',
        { patient: 'Ana', reason: '<script>x</script>' },
        'reason',
      ],
      [
        'quién lo registra',
        { patient: 'Ana', recordedBy: 'doctor-2' },
        'recordedBy',
      ],
      ['el tipo de versión', { patient: 'Ana', kind: 'diagnosis' }, 'kind'],
      ['una lista vacía', { patient: 'Ana', add: [] }, 'add'],
      [
        'más hallazgos de los que se dictan en un mensaje',
        {
          patient: 'Ana',
          remove: Array.from({ length: 21 }, () => ({ diagnosis: 'caries' })),
        },
        'remove',
      ],
    ])('rechaza %s', async (_what, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
