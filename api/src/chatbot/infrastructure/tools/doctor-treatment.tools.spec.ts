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
import { ProposeTreatmentRecordTool } from './doctor-treatment.tools';
import type { ProposeTreatmentRecordArgsDto } from './dto/doctor-plan-args.dto';

/** Jueves 24 de diciembre de 2026, 11:00 en la clínica. */
const NOW = new Date('2026-12-24T15:00:00Z');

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
    id: 't-resina-2',
    name: 'Resina compuesta',
    applicationType: 'single_tooth',
    basePrice: 350,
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
  catalogTreatment({ id: 't-control', name: 'Control', basePrice: 0 }),
];

describe('registrar un tratamiento desde el asistente del doctor', () => {
  const originalEnv = process.env;
  const patientsService = {
    findAll: jest.fn(),
    findCurrentDentalExam: jest.fn(),
  };
  const treatmentsService = { findActive: jest.fn() };
  const financesService = { getPatientDetail: jest.fn() };
  const rates = { getUsdToBob: jest.fn() };
  let repo: InMemoryChatActionRepository;
  let tool: ProposeTreatmentRecordTool;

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

  const propose = (args: Partial<ProposeTreatmentRecordArgsDto>) =>
    tool.execute(
      doctorActor,
      { patient: 'Ana Rojas', treatment: 'Resina simple', ...args },
      WEB_SESSION,
    );

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.clearAllMocks();
    process.env = { ...originalEnv, CHAT_ACTIONS_ENABLED: 'true' };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    repo = new InMemoryChatActionRepository();
    const handlers: ChatActionHandler[] = CHAT_ACTION_KINDS.map((kind) => ({
      kind,
      execute: jest.fn(),
      manualLink: jest.fn(),
    }));
    tool = new ProposeTreatmentRecordTool(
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
    withQuotes();
  });

  afterEach(() => {
    jest.useRealTimers();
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
          { patient: 'Ana Rojas', treatment: 'Resina simple', teeth: [16] },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });

      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(treatmentsService.findActive).not.toHaveBeenCalled();
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('algo que no estaba en su presupuesto', () => {
    it('propone registrarlo al precio del catálogo y avisa que se suma a lo que debe', async () => {
      const card = cardOf(await propose({ teeth: [16] }));

      expect(card.title).toBe('Tratamiento realizado');
      expect(card.lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Tratamiento', value: 'Resina simple' },
        { label: 'Pieza', value: '16' },
        { label: 'Precio', value: 'Bs. 250,00' },
        { label: 'Fecha', value: 'hoy, jueves, 24 de diciembre' },
      ]);
      expect(card.note).toBe(
        'No estaba en su presupuesto: se suma a lo que debe y el paciente lo ve en su cuenta.',
      );
      expect(card.confirmLabel).toBe('Registrar tratamiento');
    });

    it('si el modelo pegó la pieza al nombre del tratamiento, la tarjeta sale igual', async () => {
      const card = cardOf(
        await propose({ treatment: 'resina simple de la pieza 16' }),
      );

      expect(card.lines).toEqual(
        expect.arrayContaining([
          { label: 'Tratamiento', value: 'Resina simple' },
          { label: 'Pieza', value: '16' },
        ]),
      );
      expect(repo.actions[0].payload).toMatchObject({
        treatmentId: 't-resina',
        teeth: [16],
      });
    });

    it('guarda exactamente lo que se registrará y que no cumple ninguna línea', async () => {
      await propose({ teeth: [16], surfaces: ['oclusal', 'mesial'] });

      expect(repo.actions[0]).toMatchObject({
        kind: 'treatment_record',
        patientId: 'p-ana',
        payload: {
          patientId: 'p-ana',
          treatmentId: 't-resina',
          teeth: [16],
          surfaces: ['occlusal', 'mesial'],
          priceCharged: 250,
          quantity: 1,
          procedureDate: '2026-12-24',
          expectedLineKey: null,
        },
      });
      expect(repo.actions[0].payload).not.toHaveProperty('expectedLineTotal');
      expect(repo.actions[0].payload).not.toHaveProperty('expectedBob');
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Tratamiento registrado: Resina simple · pieza 16 · Ana Rojas',
      );
    });

    it('usa el precio que el doctor dijo que cobró', async () => {
      const card = cardOf(await propose({ teeth: [16], price: 180.5 }));

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'Bs. 180,50',
      });
      expect(repo.actions[0].payload).toMatchObject({ priceCharged: 180.5 });
    });

    it('muestra las caras, la fecha que dijo y la nota', async () => {
      const card = cardOf(
        await propose({
          teeth: [16],
          surfaces: ['oclusal'],
          date: '2026-12-22',
          notes: '  Sin   anestesia  ',
        }),
      );

      expect(card.lines).toEqual(
        expect.arrayContaining([
          { label: 'Caras', value: 'oclusal' },
          { label: 'Fecha', value: 'martes, 22 de diciembre' },
          { label: 'Nota', value: 'Sin anestesia' },
        ]),
      );
      expect(repo.actions[0].payload).toMatchObject({
        procedureDate: '2026-12-22',
        notes: 'Sin anestesia',
      });
    });

    it('una nota de una o dos letras no se guarda', async () => {
      await propose({ teeth: [16], notes: 'ok' });

      expect(repo.actions[0].payload).not.toHaveProperty('notes');
    });

    it('un tratamiento por unidad multiplica el precio del catálogo', async () => {
      const card = cardOf(
        await propose({ treatment: 'Elásticos', quantity: 4 }),
      );

      expect(card.lines).toEqual(
        expect.arrayContaining([
          { label: 'Cantidad', value: '4' },
          { label: 'Precio', value: 'Bs. 60,00' },
        ]),
      );
      expect(repo.actions[0].payload).toMatchObject({
        teeth: [],
        quantity: 4,
        priceCharged: 60,
      });
    });

    it('varias piezas en un tratamiento que las admite', async () => {
      const card = cardOf(
        await propose({ treatment: 'Curetaje', teeth: [17, 16] }),
      );

      expect(card.lines).toContainEqual({ label: 'Piezas', value: '16, 17' });
      expect(repo.actions[0].summary.doneMessage).toBe(
        'Tratamiento registrado: Curetaje · piezas 16, 17 · Ana Rojas',
      );
    });
  });

  describe('algo que ya estaba en su presupuesto', () => {
    beforeEach(() =>
      withQuotes(
        quoteFixture({
          id: 'q-1',
          lines: [
            {
              key: 'i-resina',
              treatment: 'Resina simple',
              treatmentId: 't-resina',
              teeth: [16],
              total: 300,
            },
            {
              key: 'i-elasticos',
              treatment: 'Elásticos',
              treatmentId: 't-elasticos',
              total: 80,
              quantity: 5,
            },
          ],
        }),
      ),
    );

    it('propone el precio presupuestado y dice que cumple ese tratamiento', async () => {
      const card = cardOf(await propose({ teeth: [16] }));

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'Bs. 300,00',
      });
      expect(card.note).toBe('Cumple un tratamiento de su presupuesto.');
      expect(repo.actions[0].payload).toMatchObject({
        priceCharged: 300,
        expectedLineKey: 'i-resina',
        expectedLineTotal: 300,
      });
    });

    it('si cobró otro precio, avisa que el presupuesto cambia', async () => {
      const card = cardOf(await propose({ teeth: [16], price: 250 }));

      expect(card.note).toBe(
        'Cumple un tratamiento de su presupuesto. El presupuesto decía Bs. 300,00: pasa a Bs. 250,00.',
      );
      expect(repo.actions[0].payload).toMatchObject({
        priceCharged: 250,
        expectedLineKey: 'i-resina',
        expectedLineTotal: 300,
      });
    });

    it('la misma resina en otra pieza no es la del presupuesto', async () => {
      const card = cardOf(await propose({ teeth: [26] }));

      expect(card.note).toContain('No estaba en su presupuesto');
      expect(repo.actions[0].payload).toMatchObject({
        priceCharged: 250,
        expectedLineKey: null,
      });
    });

    it('por unidad, sin cantidad dictada vale la del presupuesto y su precio', async () => {
      const card = cardOf(await propose({ treatment: 'Elásticos' }));

      expect(card.lines).toEqual(
        expect.arrayContaining([
          { label: 'Cantidad', value: '5' },
          { label: 'Precio', value: 'Bs. 80,00' },
        ]),
      );
      expect(card.note).toBe('Cumple un tratamiento de su presupuesto.');
    });

    it('por unidad, con otra cantidad vale el catálogo y el presupuesto cambia', async () => {
      const card = cardOf(
        await propose({ treatment: 'Elásticos', quantity: 2 }),
      );

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'Bs. 30,00',
      });
      expect(card.note).toContain(
        'El presupuesto decía Bs. 80,00: pasa a Bs. 30,00.',
      );
    });
  });

  describe('un tratamiento que cotiza en dólares', () => {
    it('muestra el precio en dólares y lo que vale hoy en bolivianos', async () => {
      const card = cardOf(
        await propose({ treatment: 'Implante', teeth: [36] }),
      );

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'USD 500,00 (Bs. 3.480,00)',
      });
      // Al confirmar, el tipo de cambio tiene que dar lo mismo.
      expect(repo.actions[0].payload).toMatchObject({
        priceCharged: 500,
        expectedBob: 3480,
      });
    });

    it('si estaba presupuestado a otro tipo de cambio, vale el del presupuesto', async () => {
      withQuotes(
        quoteFixture({
          id: 'q-1',
          lines: [
            {
              key: 'i-implante',
              treatment: 'Implante',
              treatmentId: 't-implante',
              teeth: [36],
              total: 3450,
              exchangeRate: 6.9,
            },
          ],
        }),
      );

      const card = cardOf(
        await propose({ treatment: 'Implante', teeth: [36] }),
      );

      expect(card.lines).toContainEqual({
        label: 'Precio',
        value: 'USD 500,00 (Bs. 3.450,00)',
      });
      expect(card.note).toBe('Cumple un tratamiento de su presupuesto.');
      expect(repo.actions[0].payload).not.toHaveProperty('expectedBob');
      expect(rates.getUsdToBob).not.toHaveBeenCalled();
    });

    it('sin tipo de cambio no deja tarjeta', async () => {
      rates.getUsdToBob.mockResolvedValue(null);

      await expect(
        propose({ treatment: 'Implante', teeth: [36] }),
      ).resolves.toMatchObject({ error: 'no_exchange_rate' });
      expect(repo.actions).toHaveLength(0);
    });
  });

  describe('lo que valida antes de mostrar una tarjeta', () => {
    it.each<[string, Partial<ProposeTreatmentRecordArgsDto>, string]>([
      [
        'un tratamiento que no está en el catálogo',
        { treatment: 'Blanqueamiento' },
        'treatment_not_found',
      ],
      ['falta la pieza', {}, 'tooth_required'],
      ['dos piezas en uno de una sola', { teeth: [16, 26] }, 'one_tooth_each'],
      ['una pieza que no existe', { teeth: [19] }, 'invalid_tooth'],
      [
        'piezas en uno que no las lleva',
        { treatment: 'Limpieza', teeth: [16] },
        'teeth_not_allowed',
      ],
      [
        'cantidad en uno sobre piezas',
        { teeth: [16], quantity: 2 },
        'quantity_not_allowed',
      ],
      [
        'una cara que esa pieza no tiene',
        { teeth: [11], surfaces: ['oclusal'] },
        'invalid_surface',
      ],
      [
        'caras con varias piezas',
        { treatment: 'Curetaje', teeth: [16, 17], surfaces: ['mesial'] },
        'surfaces_need_one_tooth',
      ],
      ['una fecha futura', { teeth: [16], date: '2026-12-25' }, 'future_date'],
      [
        'una fecha que no existe',
        { teeth: [16], date: '2026-02-30' },
        'invalid_date',
      ],
      [
        'un tratamiento sin precio en el catálogo',
        { treatment: 'Control' },
        'price_required',
      ],
    ])('con %s, lo dice y no propone', async (_case, args, error) => {
      await expect(propose(args)).resolves.toMatchObject({ error });
      expect(repo.actions).toHaveLength(0);
    });

    it('si varios tratamientos coinciden, pregunta cuál', async () => {
      await expect(
        propose({ treatment: 'resina', teeth: [16] }),
      ).resolves.toMatchObject({
        ambiguousTreatment: true,
        candidates: ['Resina simple', 'Resina compuesta'],
      });
      expect(repo.actions).toHaveLength(0);
    });

    it('sin diagnóstico terminado no propone: da el botón al diagnóstico', async () => {
      patientsService.findCurrentDentalExam.mockResolvedValue(null);

      const output = (await propose({ teeth: [16] })) as ToolOutputWithLinks;

      expect(output).toBeInstanceOf(ToolOutputWithLinks);
      expect(output.data).toMatchObject({ error: 'diagnosis_required' });
      expect(output.links[0].url).toContain(
        '/dashboard/pacientes/p-ana/diagnostico',
      );
      expect(output.attachments).toEqual([]);
      expect(repo.actions).toHaveLength(0);
    });
  });

  it('por WhatsApp no propone, aunque la herramienta se ejecute', async () => {
    await expect(
      tool.execute(
        doctorActor,
        { patient: 'Ana Rojas', treatment: 'Resina simple', teeth: [16] },
        WHATSAPP_LINKED,
      ),
    ).resolves.toEqual(PROPOSAL_UNAVAILABLE);
    expect(repo.actions).toHaveLength(0);
  });

  describe('los argumentos que acepta', () => {
    const validator = new ClassValidatorToolArgsValidator();
    const validate = (args: Record<string, unknown>) =>
      validator.validate(tool.argsDto, args);
    const base = { patient: 'Ana Rojas', treatment: 'Resina simple' };

    it('lo que el doctor puede dictar', async () => {
      await expect(
        validate({
          ...base,
          teeth: [16],
          surfaces: ['oclusal'],
          price: 250.5,
          quantity: 1,
          date: '2026-12-24',
          notes: 'Sin anestesia',
        }),
      ).resolves.toMatchObject({ ok: true });
    });

    it.each<[string, Record<string, unknown>, string]>([
      ['un id de paciente', { ...base, patientId: 'p-ana' }, 'patientId'],
      ['un id de doctor', { ...base, doctorId: 'doctor-2' }, 'doctorId'],
      ['un precio negativo', { ...base, price: -5 }, 'price'],
      ['un precio con tres decimales', { ...base, price: 10.123 }, 'price'],
      ['un precio como texto', { ...base, price: '250' }, 'price'],
      [
        'una cara que no existe',
        { ...base, surfaces: ['lateral'] },
        'surfaces',
      ],
      ['una cantidad cero', { ...base, quantity: 0 }, 'quantity'],
      ['una fecha mal escrita', { ...base, date: '24/12/2026' }, 'date'],
      ['HTML en la nota', { ...base, notes: '<b>hola</b>' }, 'notes'],
      ['una pieza con decimales', { ...base, teeth: [16.5] }, 'teeth'],
    ])('rechaza %s', async (_case, args, field) => {
      await expect(validate(args)).resolves.toEqual({
        ok: false,
        fields: [field],
      });
    });
  });
});
