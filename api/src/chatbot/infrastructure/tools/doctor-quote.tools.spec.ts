import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { FinancesService } from '../../../finances/application/finances.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { TreatmentsService } from '../../../treatments/application/treatments.service';
import {
  ChatActionsService,
  PROPOSAL_UNAVAILABLE,
} from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  catalogTreatment,
  doctorActor,
  patientRow,
  quoteFixture,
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
import { isProposalTool } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { ProposeQuoteChangeTool } from './doctor-quote.tools';
import type { ProposeQuoteChangeArgsDto } from './dto/doctor-plan-args.dto';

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

const CATALOG = [
  catalogTreatment({
    id: 't-resina',
    name: 'Resina simple',
    applicationType: 'single_tooth',
    basePrice: 250,
  }),
  catalogTreatment({
    id: 't-curetaje',
    name: 'Curetaje',
    applicationType: 'multiple_teeth',
    basePrice: 400,
  }),
  catalogTreatment({
    id: 't-limpieza',
    name: 'Limpieza dental',
    basePrice: 200,
  }),
  catalogTreatment({
    id: 't-elasticos',
    name: 'Elásticos',
    applicationType: 'unit',
    basePrice: 15,
  }),
  catalogTreatment({
    id: 't-implante',
    name: 'Implante',
    applicationType: 'single_tooth',
    basePrice: 500,
    currency: 'USD',
  }),
];

/** Compartido: resina por hacer, limpieza ya hecha y una corona con Bs. 100 a cuenta. */
const SHARED = quoteFixture({
  id: 'q-abierto',
  lines: [
    {
      key: 'i-resina',
      treatment: 'Resina simple',
      treatmentId: 't-resina',
      teeth: [16],
      total: 300,
    },
    {
      key: 'i-limpieza',
      treatment: 'Limpieza dental',
      treatmentId: 't-limpieza',
      total: 200,
      performedAt: new Date('2026-12-10T15:00:00Z'),
    },
    {
      key: 'i-corona',
      treatment: 'Corona',
      teeth: [26],
      total: 900,
      paid: 100,
    },
  ],
});

const DRAFT = quoteFixture({
  id: 'q-borrador',
  sharedAt: null,
  lines: [
    {
      key: 'i-resina',
      treatment: 'Resina simple',
      treatmentId: 't-resina',
      teeth: [16],
      total: 300,
    },
    { key: 'i-limpieza', treatment: 'Limpieza dental', total: 200 },
  ],
});

describe('cambios en el presupuesto desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = {
    findAll: jest.fn(),
    findCurrentDentalExam: jest.fn(),
  };
  const treatmentsService = { findActive: jest.fn() };
  const financesService = { getPatientDetail: jest.fn() };
  const rates = { getUsdToBob: jest.fn() };
  let repo: InMemoryChatActionRepository;
  let tool: ProposeQuoteChangeTool;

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

  const propose = (
    args: Partial<ProposeQuoteChangeArgsDto> &
      Pick<ProposeQuoteChangeArgsDto, 'action'>,
  ) =>
    tool.execute(doctorActor, { patient: 'Ana Rojas', ...args }, WEB_SESSION);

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
    tool = new ProposeQuoteChangeTool(
      patientsService as unknown as PatientsService,
      treatmentsService as unknown as TreatmentsService,
      financesService as unknown as FinancesService,
      rates,
      new ChatActionsService(repo, handlers, new ChatAuditLogger()),
    );
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
    ]);
    patientsService.findCurrentDentalExam.mockResolvedValue({ id: 'exam-1' });
    treatmentsService.findActive.mockResolvedValue(CATALOG);
    rates.getUsdToBob.mockResolvedValue({ rate: 6.96 });
    withQuotes(SHARED);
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
        tool.execute(
          actor,
          { action: 'share', patient: 'Ana Rojas' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(financesService.getPatientDetail).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('agregar un tratamiento', () => {
    it('en un presupuesto que el paciente ya ve, avisa que verá el cambio y el total nuevo', async () => {
      const card = cardOf(
        await propose({
          action: 'add',
          treatment: 'Curetaje',
          teeth: [17, 16],
        }),
      );

      expect(card.title).toBe('Tratamiento nuevo en el presupuesto');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Tratamiento', value: 'Curetaje' },
        { label: 'Piezas', value: '16, 17' },
        { label: 'Precio', value: 'Bs. 400,00' },
      ]);
      expect(card.note).toBe(
        'El paciente ya ve este presupuesto: verá también este cambio. El total del presupuesto pasa de Bs. 1.400,00 a Bs. 1.800,00.',
      );
      expect(card.confirmLabel).toBe('Agregar al presupuesto');
    });

    it('si el modelo pegó la pieza al nombre del tratamiento, la tarjeta sale igual', async () => {
      const card = cardOf(
        await propose({
          action: 'add',
          treatment: 'resina simple de la pieza 24',
        }),
      );

      expect(card.lines).toEqual(
        expect.arrayContaining([
          { label: 'Tratamiento', value: 'Resina simple' },
          { label: 'Pieza', value: '24' },
        ]),
      );
      expect(repo.actions[0].payload).toMatchObject({ teeth: [24] });
    });

    it('guarda el presupuesto, su total de hoy y el precio que mostró', async () => {
      await propose({ action: 'add', treatment: 'Curetaje', teeth: [16, 17] });

      expect(repo.actions[0]).toMatchObject({
        kind: 'quote_item_add',
        patientId: 'p-ana',
        payload: {
          patientId: 'p-ana',
          quoteId: 'q-abierto',
          expectedQuoteTotal: 1400,
          treatmentId: 't-curetaje',
          teeth: [16, 17],
          unitPrice: 400,
          quantity: 1,
          expectedSubtotal: 400,
        },
      });
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Agregado al presupuesto: Curetaje · piezas 16, 17 · Ana Rojas',
      );
    });

    it('en un borrador, dice que el paciente todavía no lo ve', async () => {
      withQuotes(DRAFT);

      const card = cardOf(
        await propose({ action: 'add', treatment: 'Limpieza dental' }),
      );

      expect(card.note).toBe(
        'El presupuesto queda en borrador: el paciente no lo ve hasta que lo compartas. El total del presupuesto pasa de Bs. 500,00 a Bs. 700,00.',
      );
    });

    it('con el precio que dictó el doctor', async () => {
      const card = cardOf(
        await propose({
          action: 'add',
          treatment: 'Resina simple',
          teeth: [26],
          price: 180,
        }),
      );

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'Bs. 180,00',
      });
      expect(repo.actions[0].payload).toMatchObject({
        unitPrice: 180,
        expectedSubtotal: 180,
      });
    });

    it('por unidad muestra el precio de cada una y el total', async () => {
      const card = cardOf(
        await propose({ action: 'add', treatment: 'Elásticos', quantity: 4 }),
      );

      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Tratamiento', value: 'Elásticos' },
        { label: 'Cantidad', value: '4' },
        { label: 'Precio', value: 'Bs. 15,00' },
        { label: 'Total', value: 'Bs. 60,00' },
      ]);
      expect(repo.actions[0].payload).toMatchObject({
        unitPrice: 15,
        quantity: 4,
        expectedSubtotal: 60,
      });
    });

    it('en dólares guarda el precio en dólares y lo que vale hoy en bolivianos', async () => {
      const card = cardOf(
        await propose({ action: 'add', treatment: 'Implante', teeth: [36] }),
      );

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'USD 500,00 (Bs. 3.480,00)',
      });
      expect(repo.actions[0].payload).toMatchObject({
        unitPrice: 500,
        expectedSubtotal: 3480,
      });
    });

    it('en dólares y sin tipo de cambio no deja tarjeta', async () => {
      rates.getUsdToBob.mockResolvedValue(null);

      await expect(
        propose({ action: 'add', treatment: 'Implante', teeth: [36] }),
      ).resolves.toMatchObject({ error: 'no_exchange_rate' });
      expect(repo.actions).toHaveLength(0);
    });

    describe('sin presupuesto abierto', () => {
      beforeEach(() =>
        withQuotes(
          quoteFixture({
            id: 'q-pagado',
            lines: [{ key: 'i-1', treatment: 'Consulta', total: 50, paid: 50 }],
          }),
        ),
      );

      it('propone crear uno nuevo, en borrador', async () => {
        const card = cardOf(
          await propose({ action: 'add', treatment: 'Limpieza dental' }),
        );

        expect(card.note).toBe(
          'No tiene un presupuesto abierto: se crea uno nuevo. El presupuesto queda en borrador: el paciente no lo ve hasta que lo compartas.',
        );
        expect(repo.actions[0].payload).toMatchObject({
          quoteId: null,
          expectedQuoteTotal: 0,
          treatmentId: 't-limpieza',
        });
      });

      it('sin diagnóstico terminado no propone: da el botón al diagnóstico', async () => {
        patientsService.findCurrentDentalExam.mockResolvedValue(null);

        const output = (await propose({
          action: 'add',
          treatment: 'Limpieza dental',
        })) as ToolOutputWithLinks;

        expect(output).toBeInstanceOf(ToolOutputWithLinks);
        expect(output.data).toMatchObject({ error: 'diagnosis_required' });
        expect(output.links[0].url).toContain(
          '/dashboard/pacientes/p-ana/diagnostico',
        );
        expect(repo.actions).toHaveLength(0);
      });
    });

    it('con un presupuesto abierto no vuelve a pedir el diagnóstico', async () => {
      patientsService.findCurrentDentalExam.mockResolvedValue(null);

      cardOf(await propose({ action: 'add', treatment: 'Limpieza dental' }));

      expect(patientsService.findCurrentDentalExam).not.toHaveBeenCalled();
    });

    it.each<[string, Partial<ProposeQuoteChangeArgsDto>, string]>([
      ['falta el tratamiento', {}, 'treatment_required'],
      [
        'el tratamiento no está en el catálogo',
        { treatment: 'Blanqueamiento' },
        'treatment_not_found',
      ],
      ['falta la pieza', { treatment: 'Resina simple' }, 'tooth_required'],
      [
        'la pieza no existe',
        { treatment: 'Resina simple', teeth: [19] },
        'invalid_tooth',
      ],
      [
        'lleva cantidad uno sobre piezas',
        { treatment: 'Resina simple', teeth: [16], quantity: 2 },
        'quantity_not_allowed',
      ],
    ])('si %s, lo dice y no propone', async (_case, args, error) => {
      await expect(propose({ action: 'add', ...args })).resolves.toMatchObject({
        error,
      });
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('quitar un tratamiento', () => {
    it('propone quitar el que está por realizar, con el total que queda', async () => {
      const card = cardOf(
        await propose({ action: 'remove', treatment: 'resina' }),
      );

      expect(card.title).toBe('Quitar un tratamiento del presupuesto');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Tratamiento', value: 'Resina simple' },
        { label: 'Pieza', value: '16' },
        { label: 'Precio', value: 'Bs. 300,00' },
      ]);
      expect(card.note).toBe(
        'El paciente ya ve este presupuesto: verá también este cambio. El total del presupuesto pasa de Bs. 1.400,00 a Bs. 1.100,00.',
      );
      expect(card.confirmLabel).toBe('Quitar del presupuesto');
      expect(repo.actions[0]).toMatchObject({
        kind: 'quote_item_remove',
        payload: {
          patientId: 'p-ana',
          quoteId: 'q-abierto',
          expectedQuoteTotal: 1400,
          lineKey: 'i-resina',
          expectedTotal: 300,
        },
      });
    });

    it('si el modelo pegó la pieza al nombre, quita ese tratamiento de esa pieza', async () => {
      await propose({
        action: 'remove',
        treatment: 'resina simple de la pieza 16',
      });

      expect(repo.actions[0]).toMatchObject({
        kind: 'quote_item_remove',
        payload: { lineKey: 'i-resina' },
      });
    });

    it('con la pieza pegada al nombre y en otra pieza, no quita el de al lado', async () => {
      await expect(
        propose({ action: 'remove', treatment: 'resina de la pieza 17' }),
      ).resolves.toMatchObject({ error: 'line_not_found' });
      expect(repo.actions).toHaveLength(0);
    });

    it('en un borrador no habla de lo que ve el paciente', async () => {
      withQuotes(DRAFT);

      const card = cardOf(
        await propose({ action: 'remove', treatment: 'Limpieza' }),
      );

      expect(card.note).toBe(
        'El total del presupuesto pasa de Bs. 500,00 a Bs. 300,00.',
      );
    });

    it('lo ya realizado no se quita', async () => {
      await expect(
        propose({ action: 'remove', treatment: 'Limpieza' }),
      ).resolves.toMatchObject({ error: 'already_performed' });
      expect(repo.actions).toHaveLength(0);
    });

    it('con pagos encima no propone: da el botón al presupuesto', async () => {
      const output = (await propose({
        action: 'remove',
        treatment: 'Corona',
      })) as ToolOutputWithLinks;

      expect(output).toBeInstanceOf(ToolOutputWithLinks);
      expect(output.data).toMatchObject({ error: 'line_has_payments' });
      expect(output.links[0].url).toContain('/dashboard/pacientes/p-ana');
      expect(output.attachments).toEqual([]);
      expect(repo.actions).toHaveLength(0);
    });

    it('si no está en el presupuesto, cuenta qué hay por realizar', async () => {
      await expect(
        propose({ action: 'remove', treatment: 'Endodoncia' }),
      ).resolves.toMatchObject({
        error: 'line_not_found',
        toPerform: [
          { treatment: 'Resina simple', teeth: 'pieza 16', totalBob: 300 },
          { treatment: 'Corona', teeth: 'pieza 26', totalBob: 900 },
        ],
      });
    });

    describe('cuando varios coinciden', () => {
      beforeEach(() =>
        withQuotes(
          quoteFixture({
            id: 'q-abierto',
            lines: [
              {
                key: 'i-r16',
                treatment: 'Resina simple',
                teeth: [16],
                total: 300,
              },
              {
                key: 'i-r26',
                treatment: 'Resina simple',
                teeth: [26],
                total: 300,
              },
              { key: 'i-l1', treatment: 'Limpieza dental', total: 200 },
              { key: 'i-l2', treatment: 'Limpieza dental', total: 200 },
            ],
          }),
        ),
      );

      it('pregunta cuál, sin elegir en silencio', async () => {
        await expect(
          propose({ action: 'remove', treatment: 'Resina' }),
        ).resolves.toMatchObject({
          ambiguousLine: true,
          candidates: [
            { treatment: 'Resina simple', teeth: 'pieza 16', totalBob: 300 },
            { treatment: 'Resina simple', teeth: 'pieza 26', totalBob: 300 },
          ],
        });
        expect(repo.actions).toHaveLength(0);
      });

      it('con la pieza queda uno solo', async () => {
        await propose({ action: 'remove', treatment: 'Resina', teeth: [26] });

        expect(repo.actions[0].payload).toMatchObject({ lineKey: 'i-r26' });
      });

      it('dos iguales y sin piezas: quita el último, sin preguntar', async () => {
        await propose({ action: 'remove', treatment: 'Limpieza' });

        expect(repo.actions[0].payload).toMatchObject({ lineKey: 'i-l2' });
      });
    });

    it('sin tratamiento, lo pide', async () => {
      await expect(propose({ action: 'remove' })).resolves.toMatchObject({
        error: 'treatment_required',
      });
    });
  });

  describe('compartir el presupuesto', () => {
    it('muestra lo que el paciente va a ver y avisa que se le notifica', async () => {
      withQuotes(DRAFT);

      const card = cardOf(await propose({ action: 'share' }));

      expect(card.title).toBe('Compartir el presupuesto con el paciente');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Resina simple (pieza 16)', value: 'Bs. 300,00' },
        { label: 'Limpieza dental', value: 'Bs. 200,00' },
        { label: 'Total', value: 'Bs. 500,00' },
      ]);
      expect(card.note).toBe(
        'El paciente lo verá en su cuenta. Se le avisa si tiene activados los avisos.',
      );
      expect(card.confirmLabel).toBe('Compartir presupuesto');
      expect(repo.actions[0]).toMatchObject({
        kind: 'quote_share',
        payload: {
          patientId: 'p-ana',
          quoteId: 'q-borrador',
          expectedQuoteTotal: 500,
          expectedLines: 2,
        },
      });
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Presupuesto compartido: Bs. 500,00 · Ana Rojas',
      );
    });

    it('si tiene otros presupuestos, la tarjeta dice cuál es', async () => {
      withQuotes(
        DRAFT,
        quoteFixture({
          id: 'q-viejo',
          createdAt: new Date('2026-10-05T14:00:00Z'),
          lines: [{ key: 'i-1', treatment: 'Consulta', total: 50, paid: 50 }],
        }),
      );

      const card = cardOf(await propose({ action: 'share' }));

      expect(card.lines[1]).toEqual({
        label: 'Presupuesto',
        value: 'el del 1 dic 2026',
      });
    });

    it('uno ya compartido no se comparte otra vez', async () => {
      await expect(propose({ action: 'share' })).resolves.toMatchObject({
        error: 'already_shared',
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('uno vacío no se comparte', async () => {
      withQuotes(quoteFixture({ id: 'q-vacio', sharedAt: null, lines: [] }));

      await expect(propose({ action: 'share' })).resolves.toMatchObject({
        error: 'empty_quote',
      });
    });
  });

  it.each<['remove' | 'share']>([['remove'], ['share']])(
    'sin presupuesto abierto no hay nada que cambiar (%s)',
    async (action) => {
      withQuotes();

      await expect(
        propose({ action, treatment: 'Resina' }),
      ).resolves.toMatchObject({ error: 'no_open_quote' });
      expect(repo.actions).toHaveLength(0);
    },
  );

  it('por WhatsApp no propone, aunque la herramienta se ejecute', async () => {
    await expect(
      tool.execute(
        doctorActor,
        { action: 'remove', patient: 'Ana Rojas', treatment: 'Resina' },
        WHATSAPP_LINKED,
      ),
    ).resolves.toEqual(PROPOSAL_UNAVAILABLE);
    expect(repo.actions).toHaveLength(0);
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);
    const base = { action: 'add', patient: 'Ana Rojas' };

    it('lo que el doctor puede dictar', async () => {
      await expect(
        validate({
          ...base,
          treatment: 'Resina simple',
          teeth: [16],
          price: 250,
          quantity: 1,
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['una acción que no existe', { ...base, action: 'delete' }, 'action'],
      ['un id de presupuesto', { ...base, quoteId: 'q-1' }, 'quoteId'],
      ['un id de paciente', { ...base, patientId: 'p-ana' }, 'patientId'],
      ['un precio cero', { ...base, price: 0 }, 'price'],
      ['una cantidad enorme', { ...base, quantity: 500 }, 'quantity'],
    ])('rechaza %s', async (_case, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
