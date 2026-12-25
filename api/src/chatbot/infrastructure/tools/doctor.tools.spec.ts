import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { FinancesService } from '../../../finances/application/finances.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { ReceiptsService } from '../../../receipts/application/receipts.service';
import type { ReportsService } from '../../../reports/application/reports.service';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { TOOL_REQUIREMENTS } from '../../domain/toolPermissions';
import {
  DOCTOR_ID,
  doctorActor,
  OTHER_DOCTOR_ID,
  patientRow,
} from '../../application/testing/doctor-fixtures';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { clinicDate } from './clinic-time';
import { paymentMethodLabel } from './doctor-common';
import {
  DOCTOR_TOOLS,
  GetMyMonthlyStatsTool,
  GetMyPatientsWithBalanceTool,
  GetMyTopTreatmentsTool,
  GetPanelLinkTool,
  GetPaymentsReceivedTool,
} from './doctor.tools';
import { PANEL_SCREENS } from './dto/doctor-tool-args.dto';
import type { PanelScreen } from './dto/doctor-tool-args.dto';

/**
 * Lo que recibe un doctor con permiso de administrador sin el número
 * vinculado: la explicación va en el texto del link, que la pone el sistema.
 */
const LINK_NUMBER_NOTE =
  'No se responde por este medio. El sistema agrega debajo de tu mensaje cómo verlo: no lo expliques tú ni des estos números como si fueran de la clínica.';
const LINK_NUMBER_LABEL =
  'Lo de la clínica entera te lo respondo con este número vinculado. Vincúlalo en "Mi perfil"';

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

function receipt(overrides: Record<string, unknown> = {}) {
  return {
    paymentId: 'pay-1',
    number: 'REC-000101',
    issuedAt: new Date('2026-12-24T15:30:00Z'), // 11:30 en la clínica
    patientId: 'p-ana',
    patientName: 'Ana Rojas',
    patientDocument: 'CI 7654482',
    amount: 150,
    paymentMethod: 'cash',
    notes: 'nota privada',
    lines: [],
    balanceAfter: 0,
    collectedByName: 'Dra. Lucía',
    ...overrides,
  };
}

function pathOf(output: unknown): string[] {
  return (output as ToolOutputWithLinks).links.map((link) => {
    const url = new URL(link.url);
    return `${link.label} → ${url.pathname}${url.search}`;
  });
}

describe('números, cobros y botones del doctor en el asistente', () => {
  const patientsService = { findAll: jest.fn() };
  const financesService = { listPatients: jest.fn() };
  const receiptsService = { list: jest.fn() };
  const reportsService = {
    getOperationalReport: jest.fn(),
    getFinancialReport: jest.fn(),
    getTopTreatments: jest.fn(),
  };
  const patients = patientsService as unknown as PatientsService;
  const finances = financesService as unknown as FinancesService;
  const receipts = receiptsService as unknown as ReceiptsService;
  const reports = reportsService as unknown as ReportsService;

  beforeEach(() => jest.clearAllMocks());

  it('registra las 24 herramientas del doctor, y cada una está clasificada en la matriz de permisos', () => {
    expect(DOCTOR_TOOLS).toHaveLength(24);
    const names = [
      new GetMyPatientsWithBalanceTool(patients, finances).name,
      new GetPaymentsReceivedTool(receipts).name,
      new GetMyMonthlyStatsTool(reports).name,
      new GetMyTopTreatmentsTool(reports).name,
      new GetPanelLinkTool(patients).name,
    ];
    for (const name of names) {
      expect(TOOL_REQUIREMENTS).toHaveProperty(name);
    }
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no consulta nada, aunque la herramienta se ejecute', async () => {
      await expect(
        new GetMyPatientsWithBalanceTool(patients, finances).execute(
          actor,
          { scope: 'all' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetPaymentsReceivedTool(receipts).execute(actor, {}, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetMyMonthlyStatsTool(reports).execute(actor, {}),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetMyTopTreatmentsTool(reports).execute(actor, {}),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetPanelLinkTool(patients).execute(
          actor,
          { screen: 'finances' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(financesService.listPatients).not.toHaveBeenCalled();
      expect(receiptsService.list).not.toHaveBeenCalled();
      expect(reportsService.getOperationalReport).not.toHaveBeenCalled();
      expect(reportsService.getTopTreatments).not.toHaveBeenCalled();
    });
  });

  describe('get_my_patients_with_balance', () => {
    const tool = () => new GetMyPatientsWithBalanceTool(patients, finances);

    beforeEach(() => {
      patientsService.findAll.mockResolvedValue([
        patientRow({
          id: 'p-carla',
          firstName: 'Carla',
          lastNamePaternal: 'Mendoza',
        }),
        patientRow({
          id: 'p-sofia',
          firstName: 'Sofía',
          lastNamePaternal: 'Quispe',
        }),
        patientRow({
          id: 'p-jorge',
          firstName: 'Jorge',
          lastNamePaternal: 'Mendoza',
        }),
      ]);
      financesService.listPatients.mockResolvedValue([
        { patientId: 'p-sofia', patientName: 'Sofía Quispe', balance: 0 },
        { patientId: 'p-rodrigo', patientName: 'Rodrigo Paz', balance: 1200 },
        {
          patientId: 'p-jorge',
          patientName: 'Jorge Mendoza',
          balance: 100.5,
          lastTreatmentAt: null,
        },
        {
          patientId: 'p-carla',
          patientName: 'Carla Mendoza',
          balance: 1050,
          lastTreatmentAt: new Date('2026-10-03T12:00:00Z'),
        },
      ]);
    });

    it('al doctor con permiso de administrador, sin el número vinculado, le separa lo suyo y le dice dónde se responde lo de la clínica', async () => {
      const delegate: ChatActor = { ...doctorActor, adminAccess: true };

      const result = (await tool().execute(
        delegate,
        {},
        WHATSAPP_PHONE,
      )) as ToolOutputWithLinks;

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(Object.keys(result.data as object)).toEqual([
        'wholeClinic',
        'onlyThisDoctor',
      ]);
      expect(result.data).toMatchObject({
        wholeClinic: LINK_NUMBER_NOTE,
        onlyThisDoctor: { scope: 'sus pacientes asignados', total: 2 },
      });
      expect(result.links).toEqual([
        {
          label: LINK_NUMBER_LABEL,
          url: expect.stringContaining('/dashboard/perfil') as string,
        },
      ]);
      // Con el número vinculado o en su panel, los datos de siempre.
      for (const context of [WEB_SESSION, WHATSAPP_LINKED]) {
        expect(
          JSON.stringify(await tool().execute(delegate, {}, context)),
        ).not.toContain('wholeClinic');
      }
      expect(
        JSON.stringify(await tool().execute(doctorActor, {}, WHATSAPP_PHONE)),
      ).not.toContain('wholeClinic');
    });

    it('por defecto solo SUS pacientes con saldo, de mayor a menor', async () => {
      const result = await tool().execute(doctorActor, {}, WEB_SESSION);

      expect(patientsService.findAll).toHaveBeenCalledWith(DOCTOR_ID);
      expect(result).toEqual({
        scope: 'sus pacientes asignados',
        total: 2,
        totalBalanceBob: 1150.5,
        patients: [
          {
            name: 'Carla Mendoza',
            balanceBob: 1050,
            lastTreatment: '2026-10-03',
          },
          { name: 'Jorge Mendoza', balanceBob: 100.5 },
        ],
      });
      expect(JSON.stringify(result)).not.toContain('Rodrigo');
      expect(JSON.stringify(result)).not.toContain('p-carla');
    });

    it.each([
      ['con sesión en el panel', WEB_SESSION],
      ['por WhatsApp vinculado', WHATSAPP_LINKED],
    ])(
      'con scope "all" %s ve a todos los que deben en la clínica',
      async (_how, context) => {
        const result = await tool().execute(
          doctorActor,
          { scope: 'all' },
          context,
        );

        expect(patientsService.findAll).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          scope: 'toda la clínica',
          total: 3,
          totalBalanceBob: 2350.5,
          patients: [
            { name: 'Rodrigo Paz', balanceBob: 1200 },
            { name: 'Carla Mendoza' },
            { name: 'Jorge Mendoza' },
          ],
        });
      },
    );

    it('con solo el número del perfil, pedir "all" no alcanza a pacientes ajenos', async () => {
      const result = await tool().execute(
        doctorActor,
        { scope: 'all' },
        WHATSAPP_PHONE,
      );

      expect(patientsService.findAll).toHaveBeenCalledWith(DOCTOR_ID);
      expect(result).toMatchObject({
        scope: 'sus pacientes asignados',
        total: 2,
      });
      expect(JSON.stringify(result)).not.toContain('Rodrigo');
    });

    it('muestra hasta 20 y el total cuenta a todos', async () => {
      financesService.listPatients.mockResolvedValue(
        Array.from({ length: 25 }, (_, i) => ({
          patientId: `p${i}`,
          patientName: `Paciente ${i}`,
          balance: 10,
        })),
      );

      const result = (await tool().execute(
        doctorActor,
        { scope: 'all' },
        WEB_SESSION,
      )) as { total: number; totalBalanceBob: number; patients: unknown[] };

      expect(result.total).toBe(25);
      expect(result.totalBalanceBob).toBe(250);
      expect(result.patients).toHaveLength(20);
    });
  });

  describe('get_payments_received', () => {
    const tool = () => new GetPaymentsReceivedTool(receipts);

    beforeEach(() => {
      receiptsService.list.mockResolvedValue({
        items: [
          receipt(),
          receipt({
            number: 'REC-000100',
            patientName: 'Luis Paz',
            amount: 400.456,
            paymentMethod: 'qr_baneco',
            issuedAt: new Date('2026-12-24T13:05:00Z'),
          }),
        ],
        total: 2,
        totalAmount: 550.456,
        page: 1,
        pageSize: 20,
      });
    });

    it('sin fechas trae los cobros de hoy, con total y el botón a los recibos de ese día', async () => {
      const today = clinicDate(new Date());

      const output = await tool().execute(doctorActor, {}, WEB_SESSION);

      expect(receiptsService.list).toHaveBeenCalledWith({
        from: today,
        to: today,
      });
      expect(output).toBeInstanceOf(ToolOutputWithLinks);
      expect((output as ToolOutputWithLinks).data).toEqual({
        from: today,
        to: today,
        totalPayments: 2,
        totalBob: 550.46,
        payments: [
          {
            date: '2026-12-24',
            time: '11:30',
            patient: 'Ana Rojas',
            amountBob: 150,
            method: 'efectivo',
            receipt: 'REC-000101',
          },
          {
            date: '2026-12-24',
            time: '09:05',
            patient: 'Luis Paz',
            amountBob: 400.46,
            method: 'QR',
            receipt: 'REC-000100',
          },
        ],
        buttons: ['Ver los recibos'],
        buttonsNote: expect.stringContaining(
          'debajo de este mensaje',
        ) as unknown,
      });
      expect(pathOf(output)).toEqual([
        `Ver los recibos → /dashboard/finanzas/recibos?desde=${today}&hasta=${today}`,
      ]);
      // Ni el documento, ni la nota, ni un id llegan al modelo.
      const seen = JSON.stringify((output as ToolOutputWithLinks).data);
      expect(seen).not.toContain('7654482');
      expect(seen).not.toContain('nota privada');
      expect(seen).not.toContain('pay-1');
      expect(seen).not.toContain('p-ana');
    });

    it.each([
      [{ from: '2026-12-01' }, '2026-12-01', '2026-12-01'],
      [{ to: '2026-12-05' }, '2026-12-05', '2026-12-05'],
      [{ from: '2026-12-01', to: '2026-12-24' }, '2026-12-01', '2026-12-24'],
    ])('con %j consulta del %s al %s', async (args, from, to) => {
      await tool().execute(doctorActor, args, WEB_SESSION);

      expect(receiptsService.list).toHaveBeenCalledWith({ from, to });
    });

    it('si hay más cobros de los que entran, dice cuántos no se muestran', async () => {
      receiptsService.list.mockResolvedValue({
        items: [receipt()],
        total: 45,
        totalAmount: 9000,
      });

      const output = await tool().execute(
        doctorActor,
        { from: '2026-12-01', to: '2026-12-24' },
        WEB_SESSION,
      );

      expect((output as ToolOutputWithLinks).data).toMatchObject({
        totalPayments: 45,
        totalBob: 9000,
        notShown: 44,
      });
    });

    it('rechaza un rango invertido o de más de 92 días sin consultar', async () => {
      await expect(
        tool().execute(
          doctorActor,
          { from: '2026-12-10', to: '2026-12-01' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_range' });
      await expect(
        tool().execute(
          doctorActor,
          { from: '2026-01-01', to: '2026-12-01' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_range' });
      expect(receiptsService.list).not.toHaveBeenCalled();
    });

    it('por WhatsApp van los datos sin botón', async () => {
      const output = await tool().execute(doctorActor, {}, WHATSAPP_LINKED);

      expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(output).toMatchObject({ totalPayments: 2 });
    });
  });

  describe('cómo se pagó', () => {
    it.each([
      ['cash', 'efectivo'],
      ['qr_baneco', 'QR'],
      ['transferencia', 'transferencia'],
      [null, 'sin dato'],
    ])('%s → %s', (method, label) => {
      expect(paymentMethodLabel(method)).toBe(label);
    });
  });

  describe('get_my_monthly_stats', () => {
    beforeEach(() => {
      reportsService.getOperationalReport.mockResolvedValue({
        doctors: [
          {
            appointmentsByStatus: {
              confirmed: 2,
              attended: 3,
              cancelled: 1,
              no_show: 1,
            },
            newPatients: 1,
            occupancyRate: 0.1234,
          },
        ],
      });
      reportsService.getFinancialReport.mockResolvedValue({
        doctors: [
          { doctorId: null, collected: 999, pending: 999 },
          { doctorId: OTHER_DOCTOR_ID, collected: 888, pending: 888 },
          { doctorId: DOCTOR_ID, collected: 100, pending: 130 },
        ],
      });
    });

    it('arma el mes pedido con los reportes filtrados por SU doctorId, con desglose por estado', async () => {
      const result = await new GetMyMonthlyStatsTool(reports).execute(
        doctorActor,
        { month: '2026-02' },
      );

      const query = {
        from: '2026-02-01',
        to: '2026-02-28',
        doctorId: DOCTOR_ID,
      };
      expect(reportsService.getOperationalReport).toHaveBeenCalledWith(query);
      expect(reportsService.getFinancialReport).toHaveBeenCalledWith(query);
      expect(result).toMatchObject({
        month: '2026-02',
        appointments: {
          upcomingConfirmed: 2,
          attended: 3,
          cancelled: 1,
          noShow: 1,
        },
        newPatients: 1,
        occupancyPercent: 12,
        collectedBob: 100,
        pendingBob: 130,
      });
      expect((result as { scope: string }).scope).toBe(
        'Solo este doctor (sus citas y sus pacientes asignados). NO son números de toda la clínica: esos solo los ve el administrador.',
      );
      // Desde no_show (CLI-208) el sistema sí registra las faltas.
      expect(JSON.stringify(result)).not.toContain('no registra asistencia');
    });

    describe('al doctor con permiso de administrador en el asistente', () => {
      const delegate: ChatActor = { ...doctorActor, adminAccess: true };
      const run = (actor: ChatActor, context?: typeof WEB_SESSION) =>
        new GetMyMonthlyStatsTool(reports).execute(
          actor,
          { month: '2026-02' },
          context,
        );

      it.each([
        ['en su panel', WEB_SESSION],
        ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
      ])(
        '%s los números van como siempre, y la nota no dice que solo los ve el administrador',
        async (_where, context) => {
          const result = await run(delegate, context);

          expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
          expect(result).toMatchObject({
            scope:
              'Solo este doctor (sus citas y sus pacientes asignados). NO son números de toda la clínica: esos salen de las herramientas de la clínica.',
            collectedBob: 100,
            pendingBob: 130,
          });
        },
      );

      // Con el modelo real, a «¿cuánto se cobró en la clínica?» respondía con
      // estos números como si fueran los de la clínica.
      it('con solo el número de su perfil separa lo suyo y dice dónde se responde lo de la clínica, con el link a «Mi perfil»', async () => {
        const result = (await run(
          delegate,
          WHATSAPP_PHONE,
        )) as ToolOutputWithLinks;

        expect(result).toBeInstanceOf(ToolOutputWithLinks);
        expect(Object.keys(result.data as object)).toEqual([
          'wholeClinic',
          'onlyThisDoctor',
        ]);
        expect(result.data).toMatchObject({
          wholeClinic: LINK_NUMBER_NOTE,
          onlyThisDoctor: {
            month: '2026-02',
            collectedBob: 100,
            pendingBob: 130,
          },
        });
        expect(result.links).toEqual([
          {
            label: LINK_NUMBER_LABEL,
            url: expect.stringContaining('/dashboard/perfil') as string,
          },
        ]);
        // La respuesta la escribe el modelo: la herramienta no la fija.
        expect(result.finalReply).toBeNull();
        expect(reportsService.getFinancialReport).toHaveBeenCalledWith(
          expect.objectContaining({ doctorId: DOCTOR_ID }),
        );
      });

      it.each([
        [
          'en',
          'I answer about the whole clinic with this number linked. Link it in "My profile"',
        ],
        [
          'pt',
          'O que é da clínica inteira respondo com este número vinculado. Vincule em "Meu perfil"',
        ],
      ] as const)(
        'el texto del link va en su idioma (%s)',
        async (locale, label) => {
          const result = (await run(delegate, {
            ...WHATSAPP_PHONE,
            locale,
          })) as ToolOutputWithLinks;

          expect(result.links.map((link) => link.label)).toEqual([label]);
        },
      );

      it('un doctor sin el permiso recibe por ahí los números de siempre, sin nota ni link', async () => {
        const result = await run(doctorActor, WHATSAPP_PHONE);

        expect(result).not.toBeInstanceOf(ToolOutputWithLinks);
        expect(JSON.stringify(result)).not.toContain('wholeClinic');
      });

      it.each([
        ['un paciente', UserRole.PATIENT],
        ['el administrador', UserRole.ADMIN],
      ])('la marca en %s no le abre nada', async (_who, role) => {
        const forged: ChatActor = { ...doctorActor, role, adminAccess: true };

        expect(await run(forged, WHATSAPP_PHONE)).toEqual({
          error: 'not_a_doctor',
        });
      });
    });

    it.each([
      ['2026-12', '2026-12-31'],
      ['2028-02', '2028-02-29'],
      ['2026-04', '2026-04-30'],
    ])('el mes %s termina el %s', async (month, to) => {
      await new GetMyMonthlyStatsTool(reports).execute(doctorActor, { month });

      expect(reportsService.getOperationalReport).toHaveBeenCalledWith(
        expect.objectContaining({ from: `${month}-01`, to }),
      );
    });

    it('por defecto usa el mes actual y tolera reportes vacíos', async () => {
      reportsService.getOperationalReport.mockResolvedValue({ doctors: [] });
      reportsService.getFinancialReport.mockResolvedValue({ doctors: [] });

      await expect(
        new GetMyMonthlyStatsTool(reports).execute(doctorActor, {}),
      ).resolves.toMatchObject({
        month: clinicDate(new Date()).slice(0, 7),
        appointments: {
          upcomingConfirmed: 0,
          attended: 0,
          cancelled: 0,
          noShow: 0,
        },
        newPatients: 0,
        occupancyPercent: 0,
        collectedBob: 0,
        pendingBob: 0,
      });
    });
  });

  describe('get_my_top_treatments', () => {
    it('pide el ranking del mes filtrado por SU doctorId', async () => {
      reportsService.getTopTreatments.mockResolvedValue({
        treatments: [
          { treatmentId: 't1', name: 'Limpieza dental', count: 4 },
          { treatmentId: 't2', name: 'Resina simple', count: 2 },
        ],
      });

      const result = await new GetMyTopTreatmentsTool(reports).execute(
        doctorActor,
        { month: '2026-10' },
      );

      expect(reportsService.getTopTreatments).toHaveBeenCalledWith({
        from: '2026-10-01',
        to: '2026-10-31',
        doctorId: DOCTOR_ID,
        limit: 5,
      });
      expect(result).toEqual({
        month: '2026-10',
        treatments: [
          { treatment: 'Limpieza dental', count: 4 },
          { treatment: 'Resina simple', count: 2 },
        ],
      });
    });

    it('al doctor con permiso de administrador, sin el número vinculado, le separa lo suyo y le dice dónde se responde lo de la clínica', async () => {
      reportsService.getTopTreatments.mockResolvedValue({
        treatments: [{ treatmentId: 't1', name: 'Limpieza dental', count: 4 }],
      });
      const delegate: ChatActor = { ...doctorActor, adminAccess: true };
      const tool = new GetMyTopTreatmentsTool(reports);

      const result = (await tool.execute(
        delegate,
        { month: '2026-10' },
        WHATSAPP_PHONE,
      )) as ToolOutputWithLinks;

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.data).toEqual({
        wholeClinic: LINK_NUMBER_NOTE,
        onlyThisDoctor: {
          month: '2026-10',
          treatments: [{ treatment: 'Limpieza dental', count: 4 }],
        },
      });
      expect(result.links).toEqual([
        {
          label: LINK_NUMBER_LABEL,
          url: expect.stringContaining('/dashboard/perfil') as string,
        },
      ]);
      expect(
        JSON.stringify(await tool.execute(delegate, {}, WHATSAPP_LINKED)),
      ).not.toContain('wholeClinic');
      expect(
        JSON.stringify(await tool.execute(doctorActor, {}, WHATSAPP_PHONE)),
      ).not.toContain('wholeClinic');
    });
  });

  describe('get_panel_link', () => {
    const tool = () => new GetPanelLinkTool(patients);

    beforeEach(() => {
      patientsService.findAll.mockResolvedValue([
        patientRow({
          id: 'p-ana',
          firstName: 'Ana',
          lastNamePaternal: 'Rojas',
        }),
        patientRow({
          id: 'p-ana-2',
          firstName: 'Ana',
          lastNamePaternal: 'Rojas',
          assignedDoctorId: OTHER_DOCTOR_ID,
        }),
        patientRow({
          id: 'p-luis',
          firstName: 'Luis',
          lastNamePaternal: 'Paz',
        }),
      ]);
    });

    it.each<[PanelScreen, string | undefined, string]>([
      ['agenda', undefined, 'Abrir la agenda → /dashboard/agenda'],
      [
        'agenda',
        '2026-12-29',
        'Abrir la agenda → /dashboard/agenda?dia=2026-12-29',
      ],
      ['patients', undefined, 'Ver los pacientes → /dashboard/pacientes'],
      [
        'new_patient',
        undefined,
        'Registrar paciente nuevo → /dashboard/pacientes/nuevo',
      ],
      ['finances', undefined, 'Abrir Finanzas → /dashboard/finanzas'],
      ['receipts', undefined, 'Ver los recibos → /dashboard/finanzas/recibos'],
      [
        'receipts',
        '2026-12-24',
        'Ver los recibos → /dashboard/finanzas/recibos?desde=2026-12-24&hasta=2026-12-24',
      ],
      ['profile', undefined, 'Abrir mi perfil → /dashboard/perfil'],
    ])(
      'la pantalla "%s" (día %s) no necesita un paciente',
      async (screen, date, expected) => {
        const output = await tool().execute(
          doctorActor,
          { screen, date },
          WEB_SESSION,
        );

        expect(pathOf(output)).toEqual([expected]);
        expect(patientsService.findAll).not.toHaveBeenCalled();
      },
    );

    it.each<[PanelScreen, string]>([
      ['patient_file', 'Abrir la ficha → /dashboard/pacientes/p-luis'],
      [
        'patient_treatment',
        'Registrar un tratamiento → /dashboard/pacientes/p-luis/tratamiento',
      ],
      [
        'patient_quote',
        'Ver su presupuesto → /dashboard/pacientes/p-luis/presupuesto',
      ],
      [
        'patient_diagnosis',
        'Abrir su diagnóstico → /dashboard/pacientes/p-luis/diagnostico',
      ],
      [
        'patient_invite',
        'Enviar su registro → /dashboard/pacientes/p-luis/registro',
      ],
      [
        'patient_payments',
        'Ver sus pagos → /dashboard/finanzas?paciente=p-luis',
      ],
    ])(
      'la pantalla "%s" lleva a la del paciente nombrado',
      async (screen, expected) => {
        const output = await tool().execute(
          doctorActor,
          { screen, patient: 'luis paz' },
          WEB_SESSION,
        );

        expect(pathOf(output)).toEqual([expected]);
        // El modelo solo sabe cómo se llama el botón: ni la dirección ni el id.
        const { data } = output as ToolOutputWithLinks;
        expect(data).toEqual({
          patient: 'Luis Paz',
          buttons: [expected.split(' → ')[0]],
          buttonsNote: expect.stringContaining(
            'no ofrezcas enviarlos ni escribas direcciones',
          ) as unknown,
        });
        expect(JSON.stringify(data)).not.toContain('p-luis');
        expect(JSON.stringify(data)).not.toContain('dashboard');
      },
    );

    it('cada pantalla del catálogo tiene su botón', async () => {
      for (const screen of PANEL_SCREENS) {
        const output = await tool().execute(
          doctorActor,
          { screen, patient: 'Luis Paz' },
          WEB_SESSION,
        );

        expect(output).toBeInstanceOf(ToolOutputWithLinks);
        expect((output as ToolOutputWithLinks).links).toHaveLength(1);
      }
    });

    it('una pantalla de paciente sin nombre pide el nombre', async () => {
      await expect(
        tool().execute(
          doctorActor,
          { screen: 'patient_payments' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'patient_required' });
      expect(patientsService.findAll).not.toHaveBeenCalled();
    });

    it('si dos pacientes se llaman igual devuelve los candidatos y ningún botón', async () => {
      const output = await tool().execute(
        doctorActor,
        { screen: 'patient_file', patient: 'Ana Rojas' },
        WEB_SESSION,
      );

      expect(output).toMatchObject({ ambiguous: true, total: 2 });
      expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
    });

    it('si nadie se llama así, no hay botón', async () => {
      await expect(
        tool().execute(
          doctorActor,
          { screen: 'patient_file', patient: 'Rodrigo' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'patient_not_found' });
    });

    it('con solo el número del perfil no da el botón de un paciente ajeno', async () => {
      patientsService.findAll.mockResolvedValue([]);

      const output = await tool().execute(
        doctorActor,
        { screen: 'patient_file', patient: 'Luis Paz' },
        WHATSAPP_PHONE,
      );

      expect(patientsService.findAll).toHaveBeenCalledWith(DOCTOR_ID);
      expect(output).toMatchObject({ error: 'patient_not_found' });
    });

    it('el botón va en el idioma del doctor', async () => {
      const output = await tool().execute(
        doctorActor,
        { screen: 'finances' },
        toolContext({ locale: 'en' }),
      );

      expect((output as ToolOutputWithLinks).links[0].label).toBe(
        'Open Finances',
      );
    });
  });

  describe('validación de argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it.each<[string, new () => object]>([
      ['get_my_monthly_stats', new GetMyMonthlyStatsTool(reports).argsDto],
      ['get_my_top_treatments', new GetMyTopTreatmentsTool(reports).argsDto],
      [
        'get_my_patients_with_balance',
        new GetMyPatientsWithBalanceTool(patients, finances).argsDto,
      ],
      ['get_payments_received', new GetPaymentsReceivedTool(receipts).argsDto],
    ])('%s no acepta un doctorId', async (_name, dto) => {
      await expect(
        validator.validate(dto, { doctorId: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    it('valida el formato del mes, las fechas y el alcance', async () => {
      await expect(
        validator.validate(new GetMyMonthlyStatsTool(reports).argsDto, {
          month: '2026-13',
        }),
      ).resolves.toEqual({ ok: false, fields: ['month'] });
      await expect(
        validator.validate(new GetPaymentsReceivedTool(receipts).argsDto, {
          from: 'ayer',
        }),
      ).resolves.toEqual({ ok: false, fields: ['from'] });
      await expect(
        validator.validate(
          new GetMyPatientsWithBalanceTool(patients, finances).argsDto,
          { scope: 'clinic' },
        ),
      ).resolves.toEqual({ ok: false, fields: ['scope'] });
    });

    it('get_panel_link solo acepta pantallas del catálogo y nunca un id ni una dirección', async () => {
      const dto = new GetPanelLinkTool(patients).argsDto;

      await expect(
        validator.validate(dto, { screen: 'admin' }),
      ).resolves.toEqual({ ok: false, fields: ['screen'] });
      await expect(
        validator.validate(dto, { screen: 'patient_file', patientId: 'p-1' }),
      ).resolves.toEqual({ ok: false, fields: ['patientId'] });
      await expect(
        validator.validate(dto, {
          screen: 'agenda',
          url: 'https://example.com',
        }),
      ).resolves.toEqual({ ok: false, fields: ['url'] });
    });
  });
});
