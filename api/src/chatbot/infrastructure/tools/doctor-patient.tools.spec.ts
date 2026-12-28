import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import type { PatientAppointment } from '../../../appointments/domain/PatientAppointment';
import type { FinancesService } from '../../../finances/application/finances.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import {
  DOCTOR_ID,
  doctorActor,
  OTHER_DOCTOR_ID,
  patientRow,
  ROW_WITHOUT_RECORD,
} from '../../application/testing/doctor-fixtures';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import {
  DOCTOR_PATIENT_TOOLS,
  FindPatientsTool,
  GetPatientPaymentsTool,
  GetPatientSummaryTool,
  GetPatientTreatmentsTool,
} from './doctor-patient.tools';

const CARLA = patientRow({
  id: 'p-carla',
  firstName: 'Carla',
  lastNamePaternal: 'Mendoza',
  phone: '+59170000001',
  birthDate: new Date('1990-05-10T00:00:00Z'),
  dni: '7654482',
});
const JORGE = patientRow({
  id: 'p-jorge',
  firstName: 'Jorge',
  lastNamePaternal: 'Mendoza',
  phone: '+59170000002',
  assignedDoctorId: OTHER_DOCTOR_ID,
});
const SOFIA = patientRow({
  id: 'p-sofia',
  firstName: 'Sofía',
  lastNamePaternal: 'Quispe',
  lastNameMaternal: 'Lima',
});

function visit(
  date: string,
  status: string,
  treatmentName: string | null = null,
): PatientAppointment {
  return {
    id: `v-${date}`,
    appointmentDatetime: new Date(`${date}T14:00:00Z`), // 10:00 en la clínica
    durationMinutes: 30,
    doctorName: 'Dra. Lucía',
    doctorWhatsapp: null,
    treatmentName,
    status,
  };
}

/** Un presupuesto con una limpieza hecha y pagada y una endodoncia por hacer. */
function quote(overrides: Record<string, unknown> = {}) {
  return {
    id: 'quote-1',
    status: 'partially_paid',
    sharedAt: new Date('2026-10-01T12:00:00Z'),
    createdAt: new Date('2026-10-01T12:00:00Z'),
    totalAmount: 950,
    totalPaid: 150,
    balance: 800,
    lines: [
      {
        key: 'k1',
        treatmentName: 'Limpieza dental',
        toothNumbers: [],
        total: 150,
        paid: 150,
        pending: 0,
        performedAt: new Date('2026-10-03T12:00:00Z'),
      },
      {
        key: 'k2',
        treatmentName: 'Endodoncia',
        toothNumbers: [36],
        total: 800,
        paid: 0,
        pending: 800,
        performedAt: null,
      },
    ],
    payments: [
      {
        id: 'pay-1',
        paymentDate: new Date('2026-10-03T15:00:00Z'),
        amount: 150,
        paymentMethod: 'cash',
        receiptNumber: 'REC-000101',
        covered: [{ treatmentName: 'Limpieza dental', amount: 150 }],
      },
    ],
    ...overrides,
  };
}

/**
 * Los datos que ve el modelo. Además de lo propio de cada consulta, sabe
 * cómo se llaman los botones que el sistema pone debajo (y nada más de
 * ellos): se comprueba aquí y se devuelve el resto.
 */
function dataOf(output: unknown): Record<string, unknown> {
  expect(output).toBeInstanceOf(ToolOutputWithLinks);
  const { data: raw, links } = output as ToolOutputWithLinks;
  const { buttons, buttonsNote, ...data } = raw as Record<string, unknown>;
  expect(buttons).toEqual(links.map((link) => link.label));
  expect(buttonsNote).toEqual(
    expect.stringContaining('debajo de este mensaje'),
  );
  return data;
}

function linksOf(output: unknown): string[] {
  return (output as ToolOutputWithLinks).links.map(
    (link) =>
      `${link.label} → ${new URL(link.url).pathname}${new URL(link.url).search}`,
  );
}

describe('consultas del doctor sobre un paciente', () => {
  const appointmentsService = {
    getPatientAppointments: jest.fn(),
    getPatientVisits: jest.fn(),
  };
  const patientsService = {
    findAll: jest.fn(),
    findToothProcedures: jest.fn(),
  };
  const financesService = { getPatientDetail: jest.fn() };
  const appointments = appointmentsService as unknown as AppointmentsService;
  const patients = patientsService as unknown as PatientsService;
  const finances = financesService as unknown as FinancesService;

  const summary = () =>
    new GetPatientSummaryTool(patients, appointments, finances);
  const treatments = () => new GetPatientTreatmentsTool(patients, finances);
  const payments = () => new GetPatientPaymentsTool(patients, finances);
  const find = () => new FindPatientsTool(patients);

  beforeEach(() => {
    jest.clearAllMocks();
    patientsService.findAll.mockResolvedValue([
      CARLA,
      JORGE,
      SOFIA,
      ROW_WITHOUT_RECORD,
    ]);
    patientsService.findToothProcedures.mockResolvedValue([]);
    appointmentsService.getPatientAppointments.mockResolvedValue([]);
    appointmentsService.getPatientVisits.mockResolvedValue([]);
    financesService.getPatientDetail.mockResolvedValue({ quotes: [] });
  });

  it('exporta las 4 herramientas', () => {
    expect(DOCTOR_PATIENT_TOOLS).toHaveLength(4);
  });

  describe.each<[string, ChatActor]>([
    ['un visitante', { kind: 'anonymous' }],
    [
      'un paciente',
      { kind: 'user', userId: 'u-1', role: UserRole.PATIENT, patientId: 'p-1' },
    ],
    [
      'el administrador',
      { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
    ],
  ])('%s', (_who, actor) => {
    it('no llega a ningún paciente, aunque la herramienta se ejecute', async () => {
      const args = { patient: 'Carla' };
      const outputs = await Promise.all([
        find().execute(actor, { query: 'Carla' }, WEB_SESSION),
        summary().execute(actor, args, WEB_SESSION),
        treatments().execute(actor, args, WEB_SESSION),
        payments().execute(actor, args, WEB_SESSION),
      ]);

      for (const output of outputs) {
        expect(output).toEqual({ error: 'not_a_doctor' });
      }
      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(financesService.getPatientDetail).not.toHaveBeenCalled();
      expect(appointmentsService.getPatientVisits).not.toHaveBeenCalled();
    });
  });

  describe('a qué pacientes alcanza', () => {
    it.each([
      ['con sesión en el panel', WEB_SESSION],
      ['por WhatsApp vinculado', WHATSAPP_LINKED],
    ])('%s busca en toda la clínica, como el panel', async (_how, context) => {
      await summary().execute(doctorActor, { patient: 'Jorge' }, context);

      expect(patientsService.findAll).toHaveBeenCalledWith(undefined);
      expect(financesService.getPatientDetail).toHaveBeenCalledWith('p-jorge');
    });

    it('con solo el número del perfil busca entre SUS asignados: uno ajeno no existe para él', async () => {
      patientsService.findAll.mockResolvedValue([CARLA, SOFIA]);

      const result = await summary().execute(
        doctorActor,
        { patient: 'Jorge Mendoza' },
        WHATSAPP_PHONE,
      );

      expect(patientsService.findAll).toHaveBeenCalledWith(DOCTOR_ID);
      expect(result).toEqual({
        error: 'patient_not_found',
        note: expect.stringContaining('asignado') as unknown,
      });
      expect(financesService.getPatientDetail).not.toHaveBeenCalled();
    });
  });

  describe('find_patients', () => {
    it('sin búsqueda lista SUS asignados y cuántos son, sin id ni documento', async () => {
      patientsService.findAll.mockResolvedValue([CARLA, SOFIA]);

      const result = await find().execute(doctorActor, {}, WEB_SESSION);

      expect(patientsService.findAll).toHaveBeenCalledWith(DOCTOR_ID);
      expect(result).toEqual({
        scope: 'sus pacientes asignados',
        total: 2,
        patients: [
          {
            name: 'Carla Mendoza',
            age: expect.any(Number) as unknown,
            documentEnding: '482',
            assignedToThisDoctor: true,
            phone: '+59170000001',
          },
          {
            name: 'Sofía Quispe Lima',
            assignedToThisDoctor: true,
            phone: null,
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain('p-carla');
      expect(JSON.stringify(result)).not.toContain('7654482');
    });

    it('con búsqueda mira toda la clínica y dice cuántos coinciden', async () => {
      const result = await find().execute(
        doctorActor,
        { query: ' mendoza ' },
        WEB_SESSION,
      );

      expect(patientsService.findAll).toHaveBeenCalledWith(undefined);
      expect(result).toMatchObject({
        scope: 'toda la clínica',
        matching: 2,
        patients: [
          { name: 'Carla Mendoza', assignedToThisDoctor: true },
          { name: 'Jorge Mendoza', assignedToThisDoctor: false },
        ],
      });
    });

    it('con onlyMine, o con solo el número del perfil, se queda en sus asignados', async () => {
      await find().execute(
        doctorActor,
        { query: 'mendoza', onlyMine: true },
        WEB_SESSION,
      );
      await find().execute(doctorActor, { query: 'mendoza' }, WHATSAPP_PHONE);

      expect(patientsService.findAll.mock.calls).toEqual([
        [DOCTOR_ID],
        [DOCTOR_ID],
      ]);
    });

    describe('cuando lo buscó entre los suyos y no está', () => {
      beforeEach(() => {
        // Jorge es de otro doctor: no viene entre los asignados.
        patientsService.findAll.mockImplementation((doctorId?: string) =>
          Promise.resolve(doctorId ? [CARLA, SOFIA] : [CARLA, JORGE, SOFIA]),
        );
      });

      it('no sale de sus asignados, y avisa que puede buscar en toda la clínica', async () => {
        const result = await find().execute(
          doctorActor,
          { query: 'jorge', onlyMine: true },
          WEB_SESSION,
        );

        expect(patientsService.findAll.mock.calls).toEqual([[DOCTOR_ID]]);
        expect(result).toEqual({
          scope: 'sus pacientes asignados',
          matching: 0,
          note: expect.stringContaining(
            'busca otra vez sin onlyMine',
          ) as unknown,
          patients: [],
        });
      });

      it('con solo el número del perfil no hay dónde más buscar: no lo sugiere', async () => {
        const result = await find().execute(
          doctorActor,
          { query: 'jorge' },
          WHATSAPP_PHONE,
        );

        expect(result).toEqual({
          scope: 'sus pacientes asignados',
          matching: 0,
          patients: [],
        });
      });

      it('si tampoco está en la clínica, no sugiere nada', async () => {
        await expect(
          find().execute(doctorActor, { query: 'zulema' }, WEB_SESSION),
        ).resolves.toEqual({
          scope: 'toda la clínica',
          matching: 0,
          patients: [],
        });
      });

      it('sin búsqueda, un doctor sin pacientes ve su lista vacía y nada más', async () => {
        patientsService.findAll.mockResolvedValue([]);

        await expect(
          find().execute(doctorActor, {}, WEB_SESSION),
        ).resolves.toEqual({
          scope: 'sus pacientes asignados',
          total: 0,
          patients: [],
        });
      });
    });

    it('respeta el límite y por defecto muestra 15', async () => {
      patientsService.findAll.mockResolvedValue(
        Array.from({ length: 20 }, (_, i) =>
          patientRow({
            id: `p${i}`,
            firstName: 'Ana',
            lastNamePaternal: `Rojas${i}`,
          }),
        ),
      );

      const byDefault = (await find().execute(
        doctorActor,
        {},
        WEB_SESSION,
      )) as { total: number; patients: unknown[] };
      const limited = (await find().execute(
        doctorActor,
        { limit: 2 },
        WEB_SESSION,
      )) as { patients: unknown[] };

      expect(byDefault.total).toBe(20);
      expect(byDefault.patients).toHaveLength(15);
      expect(limited.patients).toHaveLength(2);
    });
  });

  describe('get_patient_summary', () => {
    it('si varios coinciden devuelve los candidatos para preguntar cuál, sin consultar nada más', async () => {
      const result = await summary().execute(
        doctorActor,
        { patient: 'mendoza' },
        WEB_SESSION,
      );

      expect(result).toMatchObject({
        ambiguous: true,
        total: 2,
        candidates: [
          { name: 'Carla Mendoza', documentEnding: '482' },
          { name: 'Jorge Mendoza' },
        ],
      });
      expect(financesService.getPatientDetail).not.toHaveBeenCalled();
    });

    it('si nadie coincide en la clínica, lo dice y no consulta nada más', async () => {
      const result = await summary().execute(
        doctorActor,
        { patient: 'Rodrigo Paz' },
        WEB_SESSION,
      );

      expect(result).toEqual({
        error: 'patient_not_found',
        note: expect.stringContaining('Agenda del panel') as unknown,
      });
      expect(appointmentsService.getPatientVisits).not.toHaveBeenCalled();
    });

    it('arma el resumen: datos, próxima cita, visitas y faltas, tratamientos y lo pendiente', async () => {
      appointmentsService.getPatientAppointments.mockResolvedValue([
        visit('2099-10-09', 'confirmed', 'Resina simple'),
      ]);
      appointmentsService.getPatientVisits.mockResolvedValue([
        visit('2026-10-05', 'no_show'),
        visit('2026-10-03', 'confirmed', 'Limpieza dental'),
        visit('2026-09-01', 'attended'),
      ]);
      patientsService.findToothProcedures.mockResolvedValue([
        {
          procedureDate: new Date('2026-09-01T12:00:00Z'),
          treatmentName: 'Resina simple',
          toothNumber: 16,
          notes: 'privado',
        },
        {
          procedureDate: new Date('2026-10-03T12:00:00Z'),
          treatmentName: 'Limpieza dental',
          toothNumber: null,
        },
      ]);
      financesService.getPatientDetail.mockResolvedValue({ quotes: [quote()] });

      const output = await summary().execute(
        doctorActor,
        { patient: 'carla' },
        WEB_SESSION,
      );

      expect(appointmentsService.getPatientAppointments).toHaveBeenCalledWith(
        'p-carla',
        'upcoming',
        1,
      );
      expect(appointmentsService.getPatientVisits).toHaveBeenCalledWith(
        'p-carla',
      );
      expect(dataOf(output)).toEqual({
        name: 'Carla Mendoza',
        phone: '+59170000001',
        age: expect.any(Number) as unknown,
        assignedToThisDoctor: true,
        nextAppointment: {
          date: '2099-10-09',
          weekday: 'viernes',
          time: '10:00',
          treatment: 'Resina simple',
        },
        lastVisit: {
          date: '2026-10-03',
          weekday: 'sábado',
          time: '10:00',
          treatment: 'Limpieza dental',
        },
        visits: 2,
        missedAppointments: 1,
        lastMissed: { date: '2026-10-05', weekday: 'lunes', time: '10:00' },
        treatmentsDone: {
          total: 2,
          latest: [
            { date: '2026-10-03', treatment: 'Limpieza dental' },
            { date: '2026-09-01', treatment: 'Resina simple', tooth: 16 },
          ],
        },
        quotes: [
          {
            quote: 1,
            status: 'pago parcial',
            sharedWithPatient: true,
            totalBob: 950,
            paidBob: 150,
            balanceBob: 800,
            // El número de la línea es el del presupuesto entero (la
            // limpieza, ya hecha y pagada, es la 1): con ese se cobra.
            pendingLines: [
              {
                line: 2,
                treatment: 'Endodoncia',
                teeth: 'pieza 36',
                pendingBob: 800,
                status: 'por realizar',
              },
            ],
          },
        ],
        note: expect.stringContaining('no asistió') as unknown,
      });
      expect(linksOf(output)).toEqual([
        'Abrir la ficha → /dashboard/pacientes/p-carla',
        'Ver sus pagos → /dashboard/finanzas?paciente=p-carla',
      ]);
      // Ni la nota clínica ni un id llegan al modelo.
      const seen = JSON.stringify(dataOf(output));
      expect(seen).not.toContain('privado');
      expect(seen).not.toContain('p-carla');
      expect(seen).not.toContain('quote-1');
    });

    it('un paciente sin citas ni presupuesto no rompe el resumen', async () => {
      const output = await summary().execute(
        doctorActor,
        { patient: 'Jorge' },
        WEB_SESSION,
      );

      expect(dataOf(output)).toMatchObject({
        name: 'Jorge Mendoza',
        assignedToThisDoctor: false,
        nextAppointment: null,
        lastVisit: null,
        visits: 0,
        missedAppointments: 0,
        treatmentsDone: { total: 0, latest: [] },
        quotes: [],
      });
      expect(dataOf(output)).not.toHaveProperty('age');
      expect(dataOf(output)).not.toHaveProperty('lastMissed');
    });

    it('por WhatsApp no agrega botones: van los datos solos', async () => {
      const output = await summary().execute(
        doctorActor,
        { patient: 'carla' },
        WHATSAPP_LINKED,
      );

      expect(output).not.toBeInstanceOf(ToolOutputWithLinks);
      expect(output).toMatchObject({ name: 'Carla Mendoza' });
    });
  });

  describe('get_patient_treatments', () => {
    it('lista cada presupuesto con sus tratamientos numerados', async () => {
      financesService.getPatientDetail.mockResolvedValue({
        quotes: [
          quote(),
          quote({
            id: 'quote-0',
            status: 'paid',
            sharedAt: null,
            createdAt: new Date('2026-06-01T12:00:00Z'),
            totalAmount: 200.004,
            totalPaid: 200.004,
            balance: 0,
            lines: [],
          }),
        ],
      });

      const output = await treatments().execute(
        doctorActor,
        { patient: 'Carla' },
        WEB_SESSION,
      );

      expect(dataOf(output)).toEqual({
        name: 'Carla Mendoza',
        totalQuotes: 2,
        balanceBob: 800,
        quotes: [
          {
            quote: 1,
            created: '2026-10-01',
            status: 'pago parcial',
            sharedWithPatient: true,
            totalBob: 950,
            paidBob: 150,
            balanceBob: 800,
            lines: [
              {
                line: 1,
                treatment: 'Limpieza dental',
                totalBob: 150,
                paidBob: 150,
                pendingBob: 0,
                status: 'realizado el 2026-10-03',
              },
              {
                line: 2,
                treatment: 'Endodoncia',
                teeth: 'pieza 36',
                totalBob: 800,
                paidBob: 0,
                pendingBob: 800,
                status: 'por realizar',
              },
            ],
          },
          {
            quote: 2,
            created: '2026-06-01',
            status: 'pagado',
            sharedWithPatient: false,
            totalBob: 200,
            paidBob: 200,
            balanceBob: 0,
            lines: [],
          },
        ],
      });
      expect(linksOf(output)).toEqual([
        'Ver su presupuesto → /dashboard/pacientes/p-carla/presupuesto',
        'Registrar un tratamiento → /dashboard/pacientes/p-carla/tratamiento',
      ]);
    });

    it('sin presupuestos lo dice', async () => {
      const output = await treatments().execute(
        doctorActor,
        { patient: 'Carla' },
        WEB_SESSION,
      );

      expect(dataOf(output)).toMatchObject({
        totalQuotes: 0,
        balanceBob: 0,
        quotes: [],
        note: expect.stringContaining('no tiene presupuestos') as unknown,
      });
    });

    it('muestra hasta 5 presupuestos y 25 líneas, diciendo cuántas faltan', async () => {
      const line = quote().lines[1];
      financesService.getPatientDetail.mockResolvedValue({
        quotes: Array.from({ length: 7 }, () =>
          quote({ lines: Array.from({ length: 28 }, () => line) }),
        ),
      });

      const data = dataOf(
        await treatments().execute(
          doctorActor,
          { patient: 'Carla' },
          WEB_SESSION,
        ),
      ) as {
        totalQuotes: number;
        quotes: { lines: unknown[]; linesNotShown: number }[];
      };

      expect(data.totalQuotes).toBe(7);
      expect(data.quotes).toHaveLength(5);
      expect(data.quotes[0].lines).toHaveLength(25);
      expect(data.quotes[0].linesNotShown).toBe(3);
    });

    it('un estado de presupuesto que no se conoce se muestra tal cual', async () => {
      financesService.getPatientDetail.mockResolvedValue({
        quotes: [quote({ status: 'draft' })],
      });

      const data = dataOf(
        await treatments().execute(
          doctorActor,
          { patient: 'Carla' },
          WEB_SESSION,
        ),
      ) as { quotes: { status: string }[] };

      expect(data.quotes[0].status).toBe('draft');
    });
  });

  describe('get_patient_payments', () => {
    it('junta los pagos de todos sus presupuestos, del más reciente al más antiguo', async () => {
      financesService.getPatientDetail.mockResolvedValue({
        quotes: [
          quote(),
          quote({
            balance: 0,
            payments: [
              {
                paymentDate: new Date('2026-11-20T15:00:00Z'),
                amount: 300.5,
                paymentMethod: 'qr_baneco',
                receiptNumber: 'REC-000140',
                covered: [
                  { treatmentName: 'Resina simple', amount: 200 },
                  { treatmentName: 'Limpieza dental', amount: 100.5 },
                ],
              },
              {
                paymentDate: new Date('2026-01-10T15:00:00Z'),
                amount: 50,
                paymentMethod: null,
                receiptNumber: null,
                covered: [],
              },
              {
                paymentDate: new Date('2026-01-05T15:00:00Z'),
                amount: 20,
                paymentMethod: 'transferencia',
                receiptNumber: 'REC-000001',
                covered: [],
              },
            ],
          }),
        ],
      });

      const output = await payments().execute(
        doctorActor,
        { patient: 'Carla' },
        WEB_SESSION,
      );

      expect(dataOf(output)).toEqual({
        name: 'Carla Mendoza',
        totalPayments: 4,
        totalPaidBob: 520.5,
        balanceBob: 800,
        payments: [
          {
            date: '2026-11-20',
            amountBob: 300.5,
            method: 'QR',
            receipt: 'REC-000140',
            quote: 2,
            covered: [
              { treatment: 'Resina simple', amountBob: 200 },
              { treatment: 'Limpieza dental', amountBob: 100.5 },
            ],
          },
          {
            date: '2026-10-03',
            amountBob: 150,
            method: 'efectivo',
            receipt: 'REC-000101',
            quote: 1,
            covered: [{ treatment: 'Limpieza dental', amountBob: 150 }],
          },
          {
            date: '2026-01-10',
            amountBob: 50,
            method: 'sin dato',
            receipt: null,
            quote: 2,
            covered: [],
          },
          {
            date: '2026-01-05',
            amountBob: 20,
            method: 'transferencia',
            receipt: 'REC-000001',
            quote: 2,
            covered: [],
          },
        ],
      });
      expect(linksOf(output)).toEqual([
        'Ver sus pagos → /dashboard/finanzas?paciente=p-carla',
      ]);
      expect(JSON.stringify(dataOf(output))).not.toContain('pay-1');
    });

    it('respeta el límite, pero el total cuenta todos', async () => {
      const payment = quote().payments[0];
      financesService.getPatientDetail.mockResolvedValue({
        quotes: [
          quote({ payments: Array.from({ length: 12 }, () => payment) }),
        ],
      });

      const byDefault = dataOf(
        await payments().execute(
          doctorActor,
          { patient: 'Carla' },
          WEB_SESSION,
        ),
      ) as { totalPayments: number; payments: unknown[] };
      const limited = dataOf(
        await payments().execute(
          doctorActor,
          { patient: 'Carla', limit: 3 },
          WEB_SESSION,
        ),
      ) as { totalPaidBob: number; payments: unknown[] };

      expect(byDefault.totalPayments).toBe(12);
      expect(byDefault.payments).toHaveLength(10);
      expect(limited.payments).toHaveLength(3);
      expect(limited.totalPaidBob).toBe(1800);
    });
  });

  describe('validación de argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it.each([
      ['get_patient_summary', () => summary().argsDto],
      ['get_patient_treatments', () => treatments().argsDto],
      ['get_patient_payments', () => payments().argsDto],
    ])('%s pide el paciente por nombre, nunca por id', async (_name, dto) => {
      await expect(
        validator.validate(dto(), { patient: 'Carla', patientId: 'p-otro' }),
      ).resolves.toEqual({ ok: false, fields: ['patientId'] });
      await expect(validator.validate(dto(), {})).resolves.toEqual({
        ok: false,
        fields: ['patient'],
      });
      await expect(
        validator.validate(dto(), { patient: 'C' }),
      ).resolves.toEqual({ ok: false, fields: ['patient'] });
    });

    it('find_patients no acepta un doctorId ni un límite fuera de rango', async () => {
      await expect(
        validator.validate(find().argsDto, { doctorId: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
      await expect(
        validator.validate(find().argsDto, { limit: 31 }),
      ).resolves.toEqual({ ok: false, fields: ['limit'] });
    });
  });
});
