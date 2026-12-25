import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { FinancesService } from '../../../finances/application/finances.service';
import type { QuotesService } from '../../../quotes/application/quotes.service';
import type { TreatmentPlanService } from '../../../quotes/application/treatment-plan.service';
import type { TreatmentsService } from '../../../treatments/application/treatments.service';
import {
  catalogTreatment,
  DOCTOR_ID,
  quoteFixture,
} from '../../application/testing/doctor-fixtures';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import { InvalidActionPayloadError } from '../../domain/ChatActionHandler';
import type { ChatActionExecution } from '../../domain/ChatActionHandler';
import {
  PLAN_ACTION_HANDLERS,
  QrChargeCreateHandler,
  QuoteItemAddHandler,
  QuoteItemRemoveHandler,
  QuoteShareHandler,
  TreatmentRecordHandler,
} from './plan.handlers';

const EXECUTION: ChatActionExecution = {
  userId: DOCTOR_ID,
  authUserId: 'auth-1',
  locale: 'es',
};
const PATIENT = '11111111-1111-4111-8111-111111111111';
const PANEL = 'http://localhost:4200/dashboard';

const CATALOG = [
  catalogTreatment({
    id: 't-resina',
    name: 'Resina simple',
    applicationType: 'single_tooth',
    basePrice: 250,
  }),
  catalogTreatment({ id: 't-limpieza', name: 'Limpieza dental' }),
  catalogTreatment({
    id: 't-curetaje',
    name: 'Curetaje',
    applicationType: 'multiple_teeth',
  }),
  catalogTreatment({
    id: 't-implante',
    name: 'Implante',
    applicationType: 'single_tooth',
    basePrice: 500,
    currency: 'USD',
  }),
];

/** Resina con Bs. 100 a cuenta, limpieza sin pagar y un curetaje de dos piezas. */
function openQuote(overrides: { resinaPaid?: number } = {}) {
  return quoteFixture({
    id: 'q-1',
    patientId: PATIENT,
    lines: [
      {
        key: 'i-resina',
        treatment: 'Resina simple',
        treatmentId: 't-resina',
        teeth: [16],
        total: 300,
        paid: overrides.resinaPaid ?? 100,
      },
      {
        key: 'i-limpieza',
        treatment: 'Limpieza dental',
        treatmentId: 't-limpieza',
        total: 200,
      },
      {
        key: 'g-curetaje',
        treatment: 'Curetaje',
        treatmentId: 't-curetaje',
        teeth: [16, 17],
        group: true,
        total: 400,
      },
    ],
  });
}

describe('manejadores de cobros, tratamientos y presupuestos', () => {
  const financesService = {
    getPatientDetail: jest.fn(),
    createQrCharge: jest.fn(),
  };
  const quotesService = {
    createForPatient: jest.fn(),
    addItem: jest.fn(),
    removeItem: jest.fn(),
    share: jest.fn(),
  };
  const planService = { registerProcedure: jest.fn() };
  const treatmentsService = { findActive: jest.fn() };
  const rates = { getUsdToBob: jest.fn() };
  const finances = financesService as unknown as FinancesService;
  const quotes = quotesService as unknown as QuotesService;
  const plan = planService as unknown as TreatmentPlanService;
  const treatments = treatmentsService as unknown as TreatmentsService;

  const qr = () => new QrChargeCreateHandler(finances);
  const record = () =>
    new TreatmentRecordHandler(plan, finances, treatments, rates);
  const add = () =>
    new QuoteItemAddHandler(finances, quotes, treatments, rates);
  const remove = () => new QuoteItemRemoveHandler(finances, quotes);
  const share = () => new QuoteShareHandler(finances, quotes);

  function withQuotes(...list: ReturnType<typeof quoteFixture>[]): void {
    financesService.getPatientDetail.mockResolvedValue({
      patientId: PATIENT,
      patientName: 'Ana Rojas',
      quotes: list,
    });
  }

  function expectNothingWritten(): void {
    expect(financesService.createQrCharge).not.toHaveBeenCalled();
    expect(planService.registerProcedure).not.toHaveBeenCalled();
    expect(quotesService.createForPatient).not.toHaveBeenCalled();
    expect(quotesService.addItem).not.toHaveBeenCalled();
    expect(quotesService.removeItem).not.toHaveBeenCalled();
    expect(quotesService.share).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.clearAllMocks();
    withQuotes(openQuote());
    treatmentsService.findActive.mockResolvedValue(CATALOG);
    rates.getUsdToBob.mockResolvedValue({ rate: 6.96 });
  });

  it('con los de la agenda, hay un manejador por cada tipo de propuesta', () => {
    const kinds = [qr(), record(), add(), remove(), share()].map(
      (handler) => handler.kind,
    );

    expect(PLAN_ACTION_HANDLERS).toHaveLength(kinds.length);
    expect(kinds.toSorted((a, b) => a.localeCompare(b))).toEqual(
      CHAT_ACTION_KINDS.filter(
        (kind) =>
          kind.startsWith('qr_charge_') ||
          kind.startsWith('treatment_') ||
          kind.startsWith('quote_'),
      ).toSorted((a, b) => a.localeCompare(b)),
    );
  });

  describe('el botón para hacerlo a mano si no se pudo guardar', () => {
    it.each([
      [
        'el cobro',
        qr,
        'Ver sus pagos',
        `${PANEL}/finanzas?paciente=${PATIENT}`,
      ],
      [
        'el tratamiento',
        record,
        'Registrar un tratamiento',
        `${PANEL}/pacientes/${PATIENT}/tratamiento`,
      ],
      [
        'agregar al presupuesto',
        add,
        'Ver su presupuesto',
        `${PANEL}/pacientes/${PATIENT}/presupuesto`,
      ],
      [
        'quitar del presupuesto',
        remove,
        'Ver su presupuesto',
        `${PANEL}/pacientes/${PATIENT}/presupuesto`,
      ],
      [
        'compartir el presupuesto',
        share,
        'Ver su presupuesto',
        `${PANEL}/pacientes/${PATIENT}/presupuesto`,
      ],
    ])('%s lleva a la pantalla de ese paciente', (_case, make, label, url) => {
      expect(make().manualLink('es', { patientId: PATIENT })).toEqual({
        label,
        url,
      });
    });

    it.each([
      ['sin datos (ya se borraron)', null],
      ['sin ese campo', {}],
      ['con algo que no es un id', { patientId: '../../admin' }],
      ['con otro tipo de dato', { patientId: 7 }],
    ])('%s lleva a la lista de pacientes, sin fallar', (_case, payload) => {
      expect(qr().manualLink('es', payload)).toEqual({
        label: 'Ver los pacientes',
        url: `${PANEL}/pacientes`,
      });
    });
  });

  describe('generar el QR', () => {
    const payload = {
      patientId: PATIENT,
      quoteId: 'q-1',
      lineKeys: ['i-resina', 'i-limpieza'],
      expectedAmount: 400,
    };

    beforeEach(() =>
      financesService.createQrCharge.mockResolvedValue({
        chargeId: 'charge-1',
        quoteId: 'q-1',
        amount: 400,
        qrImageBase64: 'iVBORw0KGgo=',
        status: 'pending',
        lines: [
          { lineKey: 'i-resina', amount: 200 },
          { lineKey: 'i-limpieza', amount: 200 },
        ],
      }),
    );

    it('lo genera con el servicio del panel, por las líneas que mostró la tarjeta', async () => {
      const result = await qr().execute(EXECUTION, payload);

      expect(financesService.createQrCharge).toHaveBeenCalledWith('q-1', [
        'i-resina',
        'i-limpieza',
      ]);
      expect(result.ref).toBe('charge-1');
      expect(result.links).toEqual([
        {
          label: 'Ver sus pagos',
          url: `${PANEL}/finanzas?paciente=${PATIENT}`,
        },
      ]);
    });

    it('deja el QR a la vista, marcado como del doctor y con el nombre del paciente', async () => {
      const result = await qr().execute(EXECUTION, payload);

      expect(result.attachments).toEqual([
        {
          type: 'qr_payment',
          chargeId: 'charge-1',
          amountBob: 400,
          imageBase64: 'iVBORw0KGgo=',
          lines: [
            { treatment: 'Resina simple', amountBob: 200 },
            { treatment: 'Limpieza dental', amountBob: 200 },
          ],
          origin: 'doctor',
          payer: 'Ana Rojas',
        },
      ]);
    });

    it('si el saldo cambió desde la tarjeta, no genera nada', async () => {
      withQuotes(openQuote({ resinaPaid: 150 }));

      await expect(qr().execute(EXECUTION, payload)).rejects.toThrow(
        new ConflictException(
          'El saldo cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('si una línea ya se pagó, vale la regla del panel', async () => {
      withQuotes(openQuote({ resinaPaid: 300 }));

      await expect(qr().execute(EXECUTION, payload)).rejects.toThrow(
        UnprocessableEntityException,
      );
      expectNothingWritten();
    });

    it('un presupuesto que no es de ese paciente es como si no existiera', async () => {
      await expect(
        qr().execute(EXECUTION, { ...payload, quoteId: 'q-de-otro' }),
      ).rejects.toThrow(NotFoundException);
      expectNothingWritten();
    });

    it.each([
      ['sin líneas', { ...payload, lineKeys: 'i-resina' }],
      ['con un monto cero', { ...payload, expectedAmount: 0 }],
      ['sin paciente', { ...payload, patientId: undefined }],
    ])('un payload %s corta la ejecución', async (_case, broken) => {
      await expect(qr().execute(EXECUTION, broken)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });

  describe('registrar un tratamiento', () => {
    /** Cumple la resina de la pieza 16 del presupuesto, al mismo precio. */
    const payload = {
      patientId: PATIENT,
      treatmentId: 't-resina',
      teeth: [16],
      surfaces: ['occlusal'],
      priceCharged: 300,
      quantity: 1,
      procedureDate: '2026-12-24',
      notes: 'Sin anestesia',
      expectedLineKey: 'i-resina',
      expectedLineTotal: 300,
    };
    /** Una resina en otra pieza: no está en el presupuesto. */
    const extra = {
      patientId: PATIENT,
      treatmentId: 't-resina',
      teeth: [26],
      priceCharged: 250,
      quantity: 1,
      procedureDate: '2026-12-24',
      expectedLineKey: null,
    };

    beforeEach(() =>
      planService.registerProcedure.mockResolvedValue([{ id: 'proc-1' }]),
    );

    it('lo registra con el servicio del panel, a nombre de quien confirma', async () => {
      const result = await record().execute(EXECUTION, payload);

      expect(planService.registerProcedure).toHaveBeenCalledWith(
        PATIENT,
        'auth-1',
        {
          teeth: [{ number: 16, surfaces: ['occlusal'] }],
          treatmentId: 't-resina',
          priceCharged: 300,
          quantity: 1,
          procedureDate: new Date('2026-12-24'),
          notes: 'Sin anestesia',
        },
      );
      expect(result).toEqual({
        ref: 'proc-1',
        links: [
          { label: 'Abrir la ficha', url: `${PANEL}/pacientes/${PATIENT}` },
        ],
      });
    });

    it('lo que no estaba en el presupuesto se registra sin caras ni nota', async () => {
      await record().execute(EXECUTION, extra);

      expect(planService.registerProcedure).toHaveBeenCalledWith(
        PATIENT,
        'auth-1',
        expect.objectContaining({
          teeth: [{ number: 26, surfaces: undefined }],
          priceCharged: 250,
          notes: undefined,
        }),
      );
    });

    it('sin identidad de sesión no registra nada', async () => {
      await expect(
        record().execute({ ...EXECUTION, authUserId: null }, payload),
      ).rejects.toThrow(ForbiddenException);
      expect(treatmentsService.findActive).not.toHaveBeenCalled();
      expectNothingWritten();
    });

    it('si el tratamiento salió del catálogo, no registra', async () => {
      treatmentsService.findActive.mockResolvedValue([]);

      await expect(record().execute(EXECUTION, payload)).rejects.toThrow(
        new ConflictException(
          'Ese tratamiento ya no está en el catálogo. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it.each<[string, () => void, Record<string, unknown>]>([
      ['la línea del presupuesto ya no está', () => withQuotes(), payload],
      [
        'el precio de esa línea cambió',
        () => undefined,
        { ...payload, expectedLineTotal: 280 },
      ],
      [
        'ahora sí está en el presupuesto y la tarjeta decía que no',
        () => undefined,
        { ...extra, teeth: [16] },
      ],
    ])('si %s, no registra', async (_case, arrange, changed) => {
      arrange();

      await expect(record().execute(EXECUTION, changed)).rejects.toThrow(
        new ConflictException(
          'El presupuesto cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    describe('un tratamiento en dólares', () => {
      const inUsd = {
        patientId: PATIENT,
        treatmentId: 't-implante',
        teeth: [36],
        priceCharged: 500,
        quantity: 1,
        procedureDate: '2026-12-24',
        expectedLineKey: null,
        expectedBob: 3480,
      };

      it('con el mismo tipo de cambio que mostró la tarjeta, lo registra', async () => {
        await record().execute(EXECUTION, inUsd);

        expect(planService.registerProcedure).toHaveBeenCalledWith(
          PATIENT,
          'auth-1',
          expect.objectContaining({ priceCharged: 500 }),
        );
      });

      it.each([
        ['cambió', { rate: 6.97 }],
        ['no está disponible', null],
      ])('si el tipo de cambio %s, no registra', async (_case, rate) => {
        rates.getUsdToBob.mockResolvedValue(rate);

        await expect(record().execute(EXECUTION, inUsd)).rejects.toThrow(
          new ConflictException(
            'El tipo de cambio cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
          ),
        );
        expectNothingWritten();
      });
    });

    it('deja pasar el rechazo del servicio (falta el diagnóstico, QR pendiente)', async () => {
      planService.registerProcedure.mockRejectedValue(
        new ConflictException('Primero termina el diagnóstico del paciente.'),
      );

      await expect(record().execute(EXECUTION, payload)).rejects.toThrow(
        'Primero termina el diagnóstico del paciente.',
      );
    });

    it.each([
      ['con una fecha que no lo es', { ...payload, procedureDate: 'ayer' }],
      ['con un precio cero', { ...payload, priceCharged: 0 }],
      ['con piezas que no son números', { ...payload, teeth: ['16'] }],
      ['con caras que no son texto', { ...payload, surfaces: [3] }],
      ['sin cantidad', { ...payload, quantity: undefined }],
    ])('un payload %s corta la ejecución', async (_case, broken) => {
      await expect(record().execute(EXECUTION, broken)).rejects.toThrow(
        InvalidActionPayloadError,
      );
      expectNothingWritten();
    });
  });

  describe('agregar al presupuesto', () => {
    const payload = {
      patientId: PATIENT,
      quoteId: 'q-1',
      expectedQuoteTotal: 900,
      treatmentId: 't-resina',
      teeth: [26],
      unitPrice: 180,
      quantity: 1,
      expectedSubtotal: 180,
    };

    it('lo agrega al presupuesto abierto, con el precio que mostró la tarjeta', async () => {
      const result = await add().execute(EXECUTION, payload);

      expect(quotesService.createForPatient).not.toHaveBeenCalled();
      expect(quotesService.addItem).toHaveBeenCalledWith('q-1', {
        treatmentId: 't-resina',
        toothNumbers: [26],
        customPrice: 180,
        quantity: 1,
      });
      expect(result).toEqual({
        ref: 'q-1',
        links: [
          {
            label: 'Ver su presupuesto',
            url: `${PANEL}/pacientes/${PATIENT}/presupuesto`,
          },
        ],
      });
    });

    it('sin presupuesto abierto crea uno y agrega ahí', async () => {
      withQuotes();
      quotesService.createForPatient.mockResolvedValue({ id: 'q-nuevo' });

      const result = await add().execute(EXECUTION, {
        ...payload,
        quoteId: null,
        expectedQuoteTotal: 0,
      });

      expect(quotesService.createForPatient).toHaveBeenCalledWith(PATIENT);
      expect(quotesService.addItem).toHaveBeenCalledWith(
        'q-nuevo',
        expect.objectContaining({ treatmentId: 't-resina' }),
      );
      expect(result.ref).toBe('q-nuevo');
    });

    it.each<[string, Record<string, unknown>]>([
      ['el total del presupuesto cambió', { expectedQuoteTotal: 600 }],
      ['la tarjeta era de otro presupuesto', { quoteId: 'q-anterior' }],
      [
        'ahora hay uno abierto y la tarjeta iba a crear otro',
        { quoteId: null, expectedQuoteTotal: 0 },
      ],
    ])('si %s, no agrega nada', async (_case, changed) => {
      await expect(
        add().execute(EXECUTION, { ...payload, ...changed }),
      ).rejects.toThrow(
        new ConflictException(
          'El presupuesto cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('en dólares, si el tipo de cambio ya no da lo que mostró la tarjeta, no agrega', async () => {
      rates.getUsdToBob.mockResolvedValue({ rate: 7 });

      await expect(
        add().execute(EXECUTION, {
          ...payload,
          treatmentId: 't-implante',
          teeth: [36],
          unitPrice: 500,
          expectedSubtotal: 3480,
        }),
      ).rejects.toThrow(
        new ConflictException(
          'El tipo de cambio cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('en dólares, con el mismo tipo de cambio guarda el precio en dólares', async () => {
      await add().execute(EXECUTION, {
        ...payload,
        treatmentId: 't-implante',
        teeth: [36],
        unitPrice: 500,
        expectedSubtotal: 3480,
      });

      expect(quotesService.addItem).toHaveBeenCalledWith(
        'q-1',
        expect.objectContaining({ customPrice: 500 }),
      );
    });

    it('si el tratamiento salió del catálogo, no agrega', async () => {
      treatmentsService.findActive.mockResolvedValue([]);

      await expect(add().execute(EXECUTION, payload)).rejects.toThrow(
        ConflictException,
      );
      expectNothingWritten();
    });
  });

  describe('quitar del presupuesto', () => {
    const payload = {
      patientId: PATIENT,
      quoteId: 'q-1',
      expectedQuoteTotal: 900,
      lineKey: 'i-limpieza',
      expectedTotal: 200,
    };

    it('lo quita con el servicio del panel', async () => {
      const result = await remove().execute(EXECUTION, payload);

      expect(quotesService.removeItem).toHaveBeenCalledWith(
        'q-1',
        'i-limpieza',
      );
      expect(result.ref).toBe('q-1');
      expect(result.links[0].label).toBe('Ver su presupuesto');
    });

    it('un tratamiento de varias piezas se quita por una de sus filas', async () => {
      await remove().execute(EXECUTION, {
        ...payload,
        lineKey: 'g-curetaje',
        expectedTotal: 400,
      });

      // Quitar una fila del grupo quita el grupo entero (QuotesService).
      expect(quotesService.removeItem).toHaveBeenCalledWith(
        'q-1',
        'g-curetaje-16',
      );
    });

    it.each<[string, Record<string, unknown>]>([
      ['esa línea ya no está', { lineKey: 'i-otra' }],
      ['su precio cambió', { expectedTotal: 150 }],
      ['el total del presupuesto cambió', { expectedQuoteTotal: 1100 }],
      [
        'entre medio recibió un pago',
        { lineKey: 'i-resina', expectedTotal: 300 },
      ],
    ])('si %s, no quita nada', async (_case, changed) => {
      await expect(
        remove().execute(EXECUTION, { ...payload, ...changed }),
      ).rejects.toThrow(
        new ConflictException(
          'El presupuesto cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora',
        ),
      );
      expectNothingWritten();
    });

    it('un presupuesto que no es de ese paciente es como si no existiera', async () => {
      await expect(
        remove().execute(EXECUTION, { ...payload, quoteId: 'q-de-otro' }),
      ).rejects.toThrow(NotFoundException);
      expectNothingWritten();
    });

    it('deja pasar el rechazo del servicio (ya se realizó)', async () => {
      quotesService.removeItem.mockRejectedValue(
        new ConflictException(
          'Este tratamiento ya se realizó: no se puede quitar del presupuesto.',
        ),
      );

      await expect(remove().execute(EXECUTION, payload)).rejects.toThrow(
        'Este tratamiento ya se realizó',
      );
    });
  });

  describe('compartir el presupuesto', () => {
    const payload = {
      patientId: PATIENT,
      quoteId: 'q-1',
      expectedQuoteTotal: 900,
      expectedLines: 3,
    };

    it('lo comparte con el servicio del panel', async () => {
      const result = await share().execute(EXECUTION, payload);

      expect(quotesService.share).toHaveBeenCalledWith('q-1');
      expect(result.ref).toBe('q-1');
    });

    it.each<[string, Record<string, unknown>]>([
      ['el total cambió', { expectedQuoteTotal: 700 }],
      ['tiene otra cantidad de tratamientos', { expectedLines: 2 }],
    ])('si %s desde la tarjeta, no lo comparte', async (_case, changed) => {
      await expect(
        share().execute(EXECUTION, { ...payload, ...changed }),
      ).rejects.toThrow(ConflictException);
      expectNothingWritten();
    });

    it('un presupuesto que no es de ese paciente es como si no existiera', async () => {
      await expect(
        share().execute(EXECUTION, { ...payload, quoteId: 'q-de-otro' }),
      ).rejects.toThrow(NotFoundException);
      expectNothingWritten();
    });
  });
});
