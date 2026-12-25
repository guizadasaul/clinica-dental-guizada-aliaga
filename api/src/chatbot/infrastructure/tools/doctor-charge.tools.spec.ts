import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { FinancesService } from '../../../finances/application/finances.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import {
  ChatActionsService,
  PROPOSAL_UNAVAILABLE,
} from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  doctorActor,
  patientRow,
  quoteFixture,
} from '../../application/testing/doctor-fixtures';
import { InMemoryChatActionRepository } from '../../application/testing/in-memory-chat-action.repository';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_LINKED,
} from '../../application/testing/tool-contexts';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import type { ChatActionHandler } from '../../domain/ChatActionHandler';
import type { ChatActor } from '../../domain/ChatActor';
import type { ActionProposalAttachment } from '../../domain/ChatAttachment';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { ProposeQrChargeTool } from './doctor-charge.tools';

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

/** Resina con Bs. 100 a cuenta, limpieza sin pagar y una consulta ya pagada. */
const QUOTE = quoteFixture({
  id: 'q-1',
  lines: [
    {
      key: 'i-resina',
      treatment: 'Resina simple',
      teeth: [16],
      total: 300,
      paid: 100,
    },
    { key: 'i-limpieza', treatment: 'Limpieza dental', total: 250 },
    { key: 'i-consulta', treatment: 'Consulta', total: 50, paid: 50 },
  ],
});

describe('cobro con QR desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = { findAll: jest.fn() };
  const financesService = {
    getPatientDetail: jest.fn(),
    createQrCharge: jest.fn(),
  };
  let repo: InMemoryChatActionRepository;
  let tool: ProposeQrChargeTool;

  function cardOf(output: unknown): ActionProposalAttachment {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks)
      .attachments[0] as ActionProposalAttachment;
  }

  function withQuotes(...quotes: ReturnType<typeof quoteFixture>[]): void {
    financesService.getPatientDetail.mockResolvedValue({
      patientId: 'p-ana',
      patientName: 'Ana Rojas',
      quotes,
    });
  }

  beforeEach(() => {
    jest.clearAllMocks();
    process.env = { ...originalEnv, CHAT_ACTIONS_ENABLED: 'true' };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    repo = new InMemoryChatActionRepository();
    const handlers: ChatActionHandler[] = CHAT_ACTION_KINDS.map((kind) => ({
      kind,
      execute: jest.fn(),
      manualLink: jest.fn(),
    }));
    tool = new ProposeQrChargeTool(
      patientsService as unknown as PatientsService,
      financesService as unknown as FinancesService,
      new ChatActionsService(repo, handlers, new ChatAuditLogger()),
    );
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
      patientRow({
        id: 'p-luis',
        firstName: 'Luis',
        lastNamePaternal: 'Rojas',
      }),
    ]);
    withQuotes(QUOTE);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
  });

  it('está marcada como propuesta en la matriz de permisos', () => {
    expect(isProposalTool(tool.name)).toBe(true);
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no propone ni lee nada, aunque la herramienta se ejecute', async () => {
      await expect(
        tool.execute(actor, { patient: 'Ana Rojas' }, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(financesService.getPatientDetail).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('propone cobrar lo pendiente y no genera ningún QR', async () => {
    const card = cardOf(
      await tool.execute(doctorActor, { patient: 'Ana Rojas' }, WEB_SESSION),
    );

    expect(card.title).toBe('Cobro con QR');
    expect(card.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      { label: 'Resina simple (pieza 16)', value: 'Bs. 200,00' },
      { label: 'Limpieza dental', value: 'Bs. 250,00' },
      { label: 'Total', value: 'Bs. 450,00' },
    ]);
    expect(card.confirmLabel).toBe('Generar QR de Bs. 450,00');
    expect(card.note).toContain('saldo completo');
    expect(financesService.createQrCharge).not.toHaveBeenCalled();
  });

  it('guarda qué líneas y qué total mostró, para comprobarlos al confirmar', async () => {
    await tool.execute(doctorActor, { patient: 'Ana Rojas' }, WEB_SESSION);

    expect(repo.actions[0]).toMatchObject({
      kind: 'qr_charge_create',
      patientId: 'p-ana',
      payload: {
        patientId: 'p-ana',
        quoteId: 'q-1',
        lineKeys: ['i-resina', 'i-limpieza'],
        expectedAmount: 450,
      },
    });
    expect(repo.actions[0].summary.doneMessage).toBe(
      'QR generado: Bs. 450,00 · Ana Rojas',
    );
  });

  it('cobra solo las líneas que el doctor eligió, por su saldo completo', async () => {
    const card = cardOf(
      await tool.execute(
        doctorActor,
        { patient: 'Ana Rojas', lines: [2, 2] },
        WEB_SESSION,
      ),
    );

    expect(card.lines).toEqual([
      { label: 'Paciente', value: 'Ana Rojas' },
      { label: 'Limpieza dental', value: 'Bs. 250,00' },
      { label: 'Total', value: 'Bs. 250,00' },
    ]);
    expect(repo.actions[0].payload).toMatchObject({
      lineKeys: ['i-limpieza'],
      expectedAmount: 250,
    });
  });

  /** Lo que se puede cobrar, con el número que cada línea tiene en el presupuesto. */
  const OWED = [
    { line: 1, treatment: 'Resina simple', teeth: 'pieza 16', pendingBob: 200 },
    { line: 2, treatment: 'Limpieza dental', pendingBob: 250 },
  ];

  it('una línea que no existe no deja tarjeta, y dice cuáles sí se pueden cobrar', async () => {
    await expect(
      tool.execute(
        doctorActor,
        { patient: 'Ana Rojas', lines: [1, 7] },
        WEB_SESSION,
      ),
    ).resolves.toEqual({
      error: 'invalid_line',
      lines: [7],
      owed: OWED,
      note: expect.stringContaining(
        'llama otra vez con esos números',
      ) as unknown,
    });
    expect(repo.actions).toHaveLength(0);
  });

  it('una línea ya pagada no deja tarjeta, y dice cuáles sí se pueden cobrar', async () => {
    await expect(
      tool.execute(
        doctorActor,
        { patient: 'Ana Rojas', lines: [1, 2, 3] },
        WEB_SESSION,
      ),
    ).resolves.toEqual({
      error: 'line_already_paid',
      lines: [3],
      owed: OWED,
      note: expect.stringContaining('ya están pagadas') as unknown,
    });
    expect(repo.actions).toHaveLength(0);
  });

  describe('cuando el doctor dijo un monto', () => {
    it('si es el saldo que se cobraría, la tarjeta sale igual', async () => {
      const card = cardOf(
        await tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', askedAmount: 450 },
          WEB_SESSION,
        ),
      );

      expect(card.confirmLabel).toBe('Generar QR de Bs. 450,00');
      // El monto guardado es el que calculó el servidor.
      expect(repo.actions[0].payload).toMatchObject({ expectedAmount: 450 });
      expect(repo.actions[0].payload).not.toHaveProperty('askedAmount');
    });

    it('si es el saldo de las líneas que eligió, también', async () => {
      const card = cardOf(
        await tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', lines: [2], askedAmount: 250 },
          WEB_SESSION,
        ),
      );

      expect(card.confirmLabel).toBe('Generar QR de Bs. 250,00');
    });

    it('si es otro monto no deja tarjeta: dice qué se puede cobrar', async () => {
      await expect(
        tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', askedAmount: 100 },
          WEB_SESSION,
        ),
      ).resolves.toEqual({
        error: 'amount_mismatch',
        askedBob: 100,
        wouldChargeBob: 450,
        owed: OWED,
        note: expect.stringContaining('saldo completo') as unknown,
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('un monto no cambia lo que se cobra: con otra línea tampoco hay tarjeta', async () => {
      await expect(
        tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', lines: [1], askedAmount: 100 },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({
        error: 'amount_mismatch',
        wouldChargeBob: 200,
      });
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('sin saldo no hay nada que cobrar', async () => {
    withQuotes(
      quoteFixture({
        id: 'q-1',
        lines: [{ key: 'i-1', treatment: 'Consulta', total: 50, paid: 50 }],
      }),
    );

    await expect(
      tool.execute(doctorActor, { patient: 'Ana Rojas' }, WEB_SESSION),
    ).resolves.toMatchObject({ error: 'no_balance' });
    expect(repo.actions).toHaveLength(0);
  });

  describe('con saldo en varios presupuestos', () => {
    const older = quoteFixture({
      id: 'q-viejo',
      createdAt: new Date('2026-10-05T14:00:00Z'),
      lines: [
        { key: 'i-corona', treatment: 'Corona', teeth: [26], total: 900 },
      ],
    });

    beforeEach(() => withQuotes(QUOTE, older));

    it('no elige uno en silencio: los muestra y pregunta', async () => {
      await expect(
        tool.execute(doctorActor, { patient: 'Ana Rojas' }, WEB_SESSION),
      ).resolves.toMatchObject({
        severalQuotes: true,
        quotes: [
          { quote: 1, created: '2026-12-01', balanceBob: 450 },
          { quote: 2, created: '2026-10-05', balanceBob: 900 },
        ],
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('con el número cobra ese, y la tarjeta dice cuál es', async () => {
      const card = cardOf(
        await tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', quote: 2 },
          WEB_SESSION,
        ),
      );

      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Presupuesto', value: 'el del 5 oct 2026' },
        { label: 'Corona (pieza 26)', value: 'Bs. 900,00' },
        { label: 'Total', value: 'Bs. 900,00' },
      ]);
      expect(repo.actions[0].payload).toMatchObject({ quoteId: 'q-viejo' });
    });

    it('un número de presupuesto que no existe no deja tarjeta', async () => {
      await expect(
        tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', quote: 3 },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_quote' });
    });

    it('un presupuesto ya pagado no deja tarjeta', async () => {
      withQuotes(
        quoteFixture({
          id: 'q-pagado',
          lines: [{ key: 'i-1', treatment: 'Consulta', total: 50, paid: 50 }],
        }),
        older,
      );

      await expect(
        tool.execute(
          doctorActor,
          { patient: 'Ana Rojas', quote: 1 },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'no_balance' });
    });
  });

  it('si el nombre coincide con varios pacientes, pregunta cuál', async () => {
    await expect(
      tool.execute(doctorActor, { patient: 'Rojas' }, WEB_SESSION),
    ).resolves.toMatchObject({ ambiguous: true, total: 2 });
    expect(financesService.getPatientDetail).not.toHaveBeenCalled();
  });

  it('la tarjeta sale en el idioma del doctor', async () => {
    const card = cardOf(
      await tool.execute(
        doctorActor,
        { patient: 'Ana Rojas', lines: [1] },
        toolContext({ locale: 'en' }),
      ),
    );

    expect(card.title).toBe('QR charge');
    expect(card.lines[1]).toEqual({
      label: 'Resina simple (tooth 16)',
      value: 'Bs. 200,00',
    });
    expect(card.confirmLabel).toBe('Generate QR for Bs. 200,00');
  });

  it('por WhatsApp no propone, aunque la herramienta se ejecute', async () => {
    await expect(
      tool.execute(doctorActor, { patient: 'Ana Rojas' }, WHATSAPP_LINKED),
    ).resolves.toEqual(PROPOSAL_UNAVAILABLE);
    expect(repo.actions).toHaveLength(0);
  });

  it('con las acciones apagadas no propone', async () => {
    process.env['CHAT_ACTIONS_ENABLED'] = 'false';

    await expect(
      tool.execute(doctorActor, { patient: 'Ana Rojas' }, WEB_SESSION),
    ).resolves.toEqual(PROPOSAL_UNAVAILABLE);
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);

    it('paciente, y opcionalmente presupuesto, líneas y el monto que pidió', async () => {
      await expect(
        validate({
          patient: 'Ana Rojas',
          quote: 1,
          lines: [1, 2],
          askedAmount: 450.5,
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it.each<[string, Record<string, unknown>, string]>([
      [
        'un id de paciente',
        { patient: 'Ana', patientId: 'p-ana' },
        'patientId',
      ],
      ['un monto para cobrar', { patient: 'Ana', amount: 10 }, 'amount'],
      [
        'un monto pedido en cero',
        { patient: 'Ana', askedAmount: 0 },
        'askedAmount',
      ],
      [
        'un monto pedido que no es un número',
        { patient: 'Ana', askedAmount: '100' },
        'askedAmount',
      ],
      ['una línea cero', { patient: 'Ana', lines: [0] }, 'lines'],
      ['una lista vacía', { patient: 'Ana', lines: [] }, 'lines'],
      ['un presupuesto fuera de rango', { patient: 'Ana', quote: 6 }, 'quote'],
    ])('rechaza %s', async (_case, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
