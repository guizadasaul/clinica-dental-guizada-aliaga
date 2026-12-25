import type { ReceiptNumberingService } from '../../../receipts/application/receipt-numbering.service';
import type { ReportsService } from '../../../reports/application/reports.service';
import type { CollectionsReport } from '../../../reports/domain/CollectionsReport';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import {
  ADMIN_COLLECTION_TOOLS,
  GetClinicCollectionsTool,
} from './admin-collections.tools';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';

const admin: ChatActor = {
  kind: 'user',
  userId: 'admin-1',
  role: UserRole.ADMIN,
  patientId: null,
};
const DOCTOR_ID = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const DECEMBER = { from: '2026-12-01', to: '2026-12-24' };

function report(overrides: Partial<CollectionsReport> = {}): CollectionsReport {
  return {
    from: '2026-12-01',
    to: '2026-12-24',
    payments: 6,
    amount: 1850.5,
    byMethod: [
      { method: 'cash', payments: 2, amount: 900 },
      { method: 'qr_baneco', payments: 1, amount: 500.5 },
      { method: 'Efectivo ', payments: 1, amount: 100.1 },
      { method: 'transferencia a Juan Pérez', payments: 1, amount: 250 },
      { method: null, payments: 1, amount: 99.9 },
    ],
    byDay: [
      { date: '2026-12-01', payments: 2, amount: 600.333 },
      { date: '2026-12-24', payments: 4, amount: 1250.167 },
    ],
    firstReceipt: 'REC-000101',
    lastReceipt: 'REC-000106',
    pendingQr: { count: 2, amount: 320.004 },
    unpaidQr: 3,
    ...overrides,
  };
}

/** Un doctor al que el administrador le dio su permiso en el asistente. */
const delegate: ChatActor = {
  kind: 'user',
  userId: 'doctor-1',
  role: UserRole.ODONTOLOGIST,
  patientId: null,
  adminAccess: true,
};

describe('get_clinic_collections: los cobros en detalle, sin pacientes', () => {
  const reportsService = { getCollectionsReport: jest.fn() };
  const numbering = { get: jest.fn() };
  const tool = () =>
    new GetClinicCollectionsTool(
      reportsService as unknown as ReportsService,
      numbering as unknown as ReceiptNumberingService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
    reportsService.getCollectionsReport.mockResolvedValue(report());
    numbering.get.mockResolvedValue({ nextNumber: 107, last: 106 });
  });

  it('exporta la herramienta', () => {
    expect(ADMIN_COLLECTION_TOOLS).toEqual([GetClinicCollectionsTool]);
  });

  it.each<ChatActor>([
    { kind: 'anonymous' },
    {
      kind: 'user',
      userId: 'd1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
    },
    { kind: 'user', userId: 'p1', role: UserRole.PATIENT, patientId: 'p1' },
    // La marca del permiso solo vale en un doctor.
    {
      kind: 'user',
      userId: 'p2',
      role: UserRole.PATIENT,
      patientId: 'p2',
      adminAccess: true,
    },
  ])(
    'no consulta nada para quien no es el administrador (%p), además de la matriz',
    async (actor) => {
      await expect(tool().execute(actor, DECEMBER)).resolves.toEqual({
        error: 'not_admin',
      });
      expect(reportsService.getCollectionsReport).not.toHaveBeenCalled();
      expect(numbering.get).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ from: '2026-12-24', to: '2026-12-01' }],
    [{ from: '2025-01-01', to: '2026-12-24' }],
  ])('rechaza el rango %p sin consultar', async (range) => {
    await expect(tool().execute(admin, range)).resolves.toMatchObject({
      error: 'invalid_range',
    });
    expect(reportsService.getCollectionsReport).not.toHaveBeenCalled();
    expect(numbering.get).not.toHaveBeenCalled();
  });

  it('pasa el rango y el doctor pedidos al reporte', async () => {
    await tool().execute(admin, { ...DECEMBER, doctorId: DOCTOR_ID });

    expect(reportsService.getCollectionsReport).toHaveBeenCalledWith({
      ...DECEMBER,
      doctorId: DOCTOR_ID,
    });
  });

  it('suma por forma de pago juntando los nombres viejos con los de ahora', async () => {
    const result = await tool().execute(admin, DECEMBER, WHATSAPP_LINKED);

    expect(result).toMatchObject({
      from: '2026-12-01',
      to: '2026-12-24',
      totals: { payments: 6, collectedBob: 1850.5 },
      byMethod: [
        { method: 'efectivo', payments: 3, collectedBob: 1000.1 },
        { method: 'QR', payments: 1, collectedBob: 500.5 },
        { method: 'otra forma de pago', payments: 1, collectedBob: 250 },
        {
          method: 'sin forma de pago registrada',
          payments: 1,
          collectedBob: 99.9,
        },
      ],
    });
  });

  it('lo que alguien escribió a mano como forma de pago no pasa por el modelo', async () => {
    const seen = JSON.stringify(await tool().execute(admin, DECEMBER));

    expect(seen).not.toContain('Juan Pérez');
    expect(seen).not.toContain('transferencia');
  });

  it('un mes o menos va día por día, con el día de la semana', async () => {
    const result = (await tool().execute(admin, DECEMBER)) as Record<
      string,
      unknown
    >;

    expect(result['byDay']).toEqual([
      {
        date: '2026-12-01',
        weekday: 'martes',
        payments: 2,
        collectedBob: 600.33,
      },
      {
        date: '2026-12-24',
        weekday: 'jueves',
        payments: 4,
        collectedBob: 1250.17,
      },
    ]);
    expect(result).not.toHaveProperty('byMonth');
  });

  it('más de un mes va mes por mes', async () => {
    reportsService.getCollectionsReport.mockResolvedValue(
      report({
        from: '2026-10-01',
        to: '2026-12-24',
        byDay: [
          { date: '2026-10-03', payments: 1, amount: 100 },
          { date: '2026-10-20', payments: 2, amount: 250.5 },
          { date: '2026-12-24', payments: 3, amount: 1500 },
        ],
      }),
    );

    const result = (await tool().execute(admin, {
      from: '2026-10-01',
      to: '2026-12-24',
    })) as Record<string, unknown>;

    expect(result['byMonth']).toEqual([
      { month: '2026-10', payments: 3, collectedBob: 350.5 },
      { month: '2026-12', payments: 3, collectedBob: 1500 },
    ]);
    expect(result).not.toHaveProperty('byDay');
  });

  it.each([
    ['31 días: día por día', { from: '2026-12-01', to: '2026-12-31' }, 'byDay'],
    [
      '32 días: mes por mes',
      { from: '2026-12-01', to: '2027-01-01' },
      'byMonth',
    ],
  ])('%s', async (_name, range, key) => {
    await expect(tool().execute(admin, range)).resolves.toHaveProperty(key);
  });

  it('dice los recibos emitidos, del primero al último, y el próximo número', async () => {
    await expect(tool().execute(admin, DECEMBER)).resolves.toMatchObject({
      receipts: {
        issued: 6,
        first: 'REC-000101',
        last: 'REC-000106',
        next: 'REC-000107',
      },
    });
  });

  it('separa los QR que todavía se pueden pagar de los que quedaron sin pagarse', async () => {
    await expect(tool().execute(admin, DECEMBER)).resolves.toMatchObject({
      qr: {
        pendingNow: { count: 2, amountBob: 320 },
        unpaidInRange: 3,
      },
    });
  });

  it('sin pagos en el rango devuelve ceros y listas vacías', async () => {
    reportsService.getCollectionsReport.mockResolvedValue(
      report({
        payments: 0,
        amount: 0,
        byMethod: [],
        byDay: [],
        firstReceipt: null,
        lastReceipt: null,
        pendingQr: { count: 0, amount: 0 },
        unpaidQr: 0,
      }),
    );

    await expect(tool().execute(admin, DECEMBER)).resolves.toMatchObject({
      totals: { payments: 0, collectedBob: 0 },
      byMethod: [],
      byDay: [],
      receipts: { issued: 0, first: null, last: null, next: 'REC-000107' },
      qr: { pendingNow: { count: 0, amountBob: 0 }, unpaidInRange: 0 },
    });
  });

  it('le avisa al modelo que son totales, sin pacientes', async () => {
    const { notes } = (await tool().execute(admin, DECEMBER)) as {
      notes: string[];
    };

    expect(notes.join(' ')).toContain(
      'aquí no hay nombres de pacientes ni lo que debe cada uno',
    );
    expect(notes.join(' ')).toContain('vencen a los 30 minutos');
  });

  describe('botones', () => {
    it('en la web lleva el botón a los reportes', async () => {
      const result = (await tool().execute(
        admin,
        DECEMBER,
        WEB_SESSION,
      )) as ToolOutputWithLinks;

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.links).toEqual([
        { label: 'Ver reportes', url: 'http://localhost:4200/dashboard' },
      ]);
      expect(result.finalReply).toBeNull();
      expect(result.data).toMatchObject({
        totals: { payments: 6, collectedBob: 1850.5 },
        buttons: ['Ver reportes'],
      });
    });

    it('por WhatsApp van los datos solos', async () => {
      const result = await tool().execute(admin, DECEMBER, WHATSAPP_LINKED);

      expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(result).not.toHaveProperty('buttons');
    });
  });

  it('un doctor con el permiso de administrador recibe lo mismo, sin el botón a los reportes', async () => {
    const onWeb = await tool().execute(delegate, DECEMBER, WEB_SESSION);

    expect(onWeb).not.toBeInstanceOf(ToolOutputWithLinks);
    expect(onWeb).not.toHaveProperty('buttons');
    expect(onWeb).toEqual(
      await tool().execute(admin, DECEMBER, WHATSAPP_LINKED),
    );
    expect(onWeb).toMatchObject({
      totals: { payments: 6, collectedBob: 1850.5 },
    });
  });

  it('solo lee: no propone nada ni depende de un interruptor', () => {
    expect(isProposalTool('get_clinic_collections')).toBe(false);
    expect(toolFeatures('get_clinic_collections')).toEqual([]);
  });

  describe('argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('exige las dos fechas y valida el doctorId', async () => {
      await expect(
        validator.validate(tool().argsDto, DECEMBER),
      ).resolves.toMatchObject({ ok: true });
      await expect(validator.validate(tool().argsDto, {})).resolves.toEqual({
        ok: false,
        fields: ['from', 'to'],
      });
      await expect(
        validator.validate(tool().argsDto, { ...DECEMBER, doctorId: 'x' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    it('un doctorId null es «todos los doctores» y no llega al servicio', async () => {
      expect(tool().parameters).toMatchObject({
        properties: { doctorId: { type: ['string', 'null'], format: 'uuid' } },
      });

      const validation = await validator.validate(tool().argsDto, {
        ...DECEMBER,
        doctorId: null,
      });

      expect(validation).toMatchObject({ ok: true });
      expect(
        (validation as { value: { doctorId?: unknown } }).value.doctorId,
      ).toBeUndefined();
    });

    it.each(['patientId', 'userId', 'role'])('no acepta %s', async (field) => {
      await expect(
        validator.validate(tool().argsDto, { ...DECEMBER, [field]: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: [field] });
    });
  });
});
