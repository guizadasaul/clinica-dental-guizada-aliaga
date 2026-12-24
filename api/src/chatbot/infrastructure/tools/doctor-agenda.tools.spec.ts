import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import {
  agendaAppointment,
  DOCTOR_ID,
  doctorActor,
} from '../../application/testing/doctor-fixtures';
import {
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { addDays, clinicDate } from './clinic-time';
import {
  AgendaChangeLinkTool,
  agendaView,
  DOCTOR_AGENDA_TOOLS,
  GetMyAgendaTool,
  GetMyFreeSlotsTool,
  GetMyNextPatientTool,
  patientName,
} from './doctor-agenda.tools';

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

describe('agenda del doctor en el asistente', () => {
  const appointmentsService = {
    getAgenda: jest.fn(),
    listTimeBlocks: jest.fn(),
    getAvailabilityRange: jest.fn(),
  };
  const appointments = appointmentsService as unknown as AppointmentsService;

  beforeEach(() => {
    jest.clearAllMocks();
    appointmentsService.getAgenda.mockResolvedValue([]);
    appointmentsService.listTimeBlocks.mockResolvedValue([]);
  });

  it('exporta las 4 herramientas de la agenda', () => {
    expect(DOCTOR_AGENDA_TOOLS).toHaveLength(4);
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no consulta ninguna agenda, aunque la herramienta se ejecute', async () => {
      await expect(
        new GetMyAgendaTool(appointments).execute(actor, {}, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetMyNextPatientTool(appointments).execute(actor),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new GetMyFreeSlotsTool(appointments).execute(actor, {}),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        new AgendaChangeLinkTool().execute(actor, {}, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
      expect(appointmentsService.listTimeBlocks).not.toHaveBeenCalled();
      expect(appointmentsService.getAvailabilityRange).not.toHaveBeenCalled();
    });
  });

  describe('get_my_agenda', () => {
    const tool = () => new GetMyAgendaTool(appointments);

    it('consulta SU agenda confirmada en el rango pedido, con límite exclusivo en hora de Bolivia', async () => {
      appointmentsService.getAgenda.mockResolvedValue([
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          firstName: 'Marta',
          lastName: 'Ejemplo',
          phone: '+59175550198',
          treatmentName: 'Limpieza',
        }),
        agendaAppointment({
          at: new Date('2099-09-28T15:00:00Z'),
          patientId: null,
          guestFirstName: 'Invitado',
          guestLastName: 'Nuevo',
          durationMinutes: 45,
        }),
      ]);

      const result = await tool().execute(
        doctorActor,
        { from: '2099-09-21', to: '2099-09-27' },
        WEB_SESSION,
      );

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith({
        doctorId: DOCTOR_ID,
        status: 'confirmed',
        from: new Date('2099-09-21T04:00:00Z'),
        to: new Date('2099-09-28T04:00:00Z'),
      });
      expect(appointmentsService.listTimeBlocks).toHaveBeenCalledWith(
        DOCTOR_ID,
        new Date('2099-09-21T04:00:00Z'),
        new Date('2099-09-28T04:00:00Z'),
      );
      expect(result).toEqual({
        from: '2099-09-21',
        to: '2099-09-27',
        status: 'confirmada',
        scope: 'mine',
        total: 2,
        appointments: [
          {
            date: '2099-09-26',
            weekday: 'sábado',
            time: '09:30',
            patient: 'Marta Ejemplo',
            phone: '+59175550198',
            status: 'confirmada',
            treatment: 'Limpieza',
            durationMinutes: 30,
          },
          {
            date: '2099-09-28',
            weekday: 'lunes',
            time: '11:00',
            patient: 'Invitado Nuevo',
            phone: null,
            status: 'confirmada',
            durationMinutes: 45,
          },
        ],
      });
      // Ningún id llega al modelo.
      expect(JSON.stringify(result)).not.toContain('appointment-1');
      expect(JSON.stringify(result)).not.toContain('p-ana');
    });

    it('incluye los horarios que el doctor reservó en esos días', async () => {
      appointmentsService.listTimeBlocks.mockResolvedValue([
        {
          id: 'block-1',
          doctorId: DOCTOR_ID,
          startsAt: new Date('2099-09-22T18:00:00Z'),
          endsAt: new Date('2099-09-22T20:00:00Z'),
          reason: 'Curso',
        },
        {
          id: 'block-2',
          doctorId: DOCTOR_ID,
          startsAt: new Date('2099-09-24T04:00:00Z'),
          endsAt: new Date('2099-09-25T04:00:00Z'),
          reason: null,
        },
      ]);

      const result = await tool().execute(
        doctorActor,
        { from: '2099-09-21', to: '2099-09-27' },
        WEB_SESSION,
      );

      expect(result).toMatchObject({
        reservedTimes: [
          {
            from: '2099-09-22 14:00',
            to: '2099-09-22 16:00',
            weekday: 'martes',
            reason: 'Curso',
          },
          {
            from: '2099-09-24 00:00',
            to: '2099-09-25 00:00',
            weekday: 'jueves',
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain('block-1');
    });

    it('sin reservas no manda la clave vacía', async () => {
      const result = await tool().execute(doctorActor, {}, WEB_SESSION);

      expect(result).not.toHaveProperty('reservedTimes');
    });

    it('sin fechas trae hoy y los 6 días siguientes (con solo hoy, "los próximos días" quedaba vacío)', async () => {
      const today = clinicDate(new Date());

      const result = await tool().execute(doctorActor, {}, WEB_SESSION);

      expect(result).toMatchObject({ from: today, to: addDays(today, 6) });
    });

    it('con no_show y sin fechas mira los últimos 30 días (las faltas siempre son pasadas)', async () => {
      const today = clinicDate(new Date());

      const result = await tool().execute(
        doctorActor,
        { status: 'no_show' },
        WEB_SESSION,
      );

      expect(result).toMatchObject({ from: addDays(today, -29), to: today });
      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ doctorId: DOCTOR_ID, status: 'no_show' }),
      );
    });

    it('con solo "from" trae ese día, y avisa que es uno solo', async () => {
      const result = await tool().execute(
        doctorActor,
        { from: '2099-09-26' },
        WEB_SESSION,
      );

      expect(result).toMatchObject({ from: '2099-09-26', to: '2099-09-26' });
      // El modelo pidió un día para «los próximos días» y dijo que la semana
      // estaba vacía.
      expect((result as { range: string }).range).toContain('Un solo día');
    });

    it('con varios días no agrega ese aviso', async () => {
      const result = await tool().execute(
        doctorActor,
        { from: '2099-09-21', to: '2099-09-27' },
        WEB_SESSION,
      );

      expect(result).not.toHaveProperty('range');
    });

    it.each([
      ['confirmed', 'confirmada'],
      ['cancelled', 'cancelada'],
      ['no_show', 'no asistió'],
      ['all', 'todas'],
    ] as const)(
      'repite el filtro en español (%s → %s): con "no_show" a la vista, el modelo lo copiaba',
      async (status, label) => {
        const result = await tool().execute(
          doctorActor,
          { status },
          WEB_SESSION,
        );

        expect(result).toMatchObject({ status: label });
        expect(JSON.stringify(result)).not.toContain('no_show');
      },
    );

    it('con status all trae los estados que ve el doctor y etiqueta cada uno', async () => {
      appointmentsService.getAgenda.mockResolvedValue([
        agendaAppointment({ at: new Date('2020-01-06T13:30:00Z') }),
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          status: 'cancelled',
        }),
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          status: 'no_show',
        }),
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          status: 'held',
        }),
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          status: 'expired',
        }),
      ]);

      const result = (await tool().execute(
        doctorActor,
        { from: '2099-09-01', to: '2099-09-30', status: 'all' },
        WEB_SESSION,
      )) as { total: number; appointments: { status: string }[] };

      const filters = (
        appointmentsService.getAgenda.mock.calls as unknown[][]
      )[0][0] as Record<string, unknown>;
      expect(filters).not.toHaveProperty('status');
      expect(result.total).toBe(3);
      // Una confirmada cuya hora ya pasó cuenta como atendida (como en Reportes).
      expect(result.appointments.map((a) => a.status)).toEqual([
        'atendida',
        'cancelada',
        'no asistió',
      ]);
    });

    it('rechaza un rango invertido o de más de 31 días sin consultar', async () => {
      await expect(
        tool().execute(
          doctorActor,
          { from: '2099-09-10', to: '2099-09-01' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_range' });
      await expect(
        tool().execute(
          doctorActor,
          { from: '2099-09-01', to: '2099-10-15' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_range' });
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('nombra genérico un paciente sin nombre y acota a 50 ítems', async () => {
      appointmentsService.getAgenda.mockResolvedValue(
        Array.from({ length: 60 }, () =>
          agendaAppointment({
            at: new Date('2099-09-26T13:30:00Z'),
            patientId: null,
          }),
        ),
      );

      const result = (await tool().execute(
        doctorActor,
        { from: '2099-09-01', to: '2099-09-30' },
        WEB_SESSION,
      )) as { total: number; appointments: Array<{ patient: string }> };

      expect(result.total).toBe(60);
      expect(result.appointments).toHaveLength(50);
      expect(result.appointments[0].patient).toBe('Paciente sin nombre');
    });

    describe('agenda de todos los doctores (scope "all")', () => {
      const others = [
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          doctorId: 'doctor-2',
          doctorName: 'Dr. Mario Paz',
        }),
      ];

      it.each([
        ['con sesión en el panel', WEB_SESSION],
        ['por WhatsApp vinculado', WHATSAPP_LINKED],
      ])(
        '%s no filtra por doctor y dice de quién es cada cita',
        async (_how, context) => {
          appointmentsService.getAgenda.mockResolvedValue(others);

          const result = await tool().execute(
            doctorActor,
            { from: '2099-09-26', scope: 'all' },
            context,
          );

          const filters = (
            appointmentsService.getAgenda.mock.calls as unknown[][]
          )[0][0] as Record<string, unknown>;
          expect(filters).not.toHaveProperty('doctorId');
          expect(result).toMatchObject({
            scope: 'all',
            appointments: [{ patient: 'Ana Rojas', doctor: 'Dr. Mario Paz' }],
          });
          // Los horarios reservados siguen siendo solo los suyos.
          expect(appointmentsService.listTimeBlocks).toHaveBeenCalledWith(
            DOCTOR_ID,
            expect.any(Date),
            expect.any(Date),
          );
        },
      );

      it('con solo el número del perfil se queda en SU agenda, aunque el modelo pida todas', async () => {
        const result = await tool().execute(
          doctorActor,
          { from: '2099-09-26', scope: 'all' },
          WHATSAPP_PHONE,
        );

        expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
          expect.objectContaining({ doctorId: DOCTOR_ID }),
        );
        expect(result).toMatchObject({ scope: 'mine' });
      });
    });
  });

  describe('get_my_next_patient', () => {
    it('trae la próxima confirmada desde ahora de SU agenda', async () => {
      appointmentsService.getAgenda.mockResolvedValue([
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          phone: '+59175550198',
        }),
      ]);
      const before = Date.now();

      const result = await new GetMyNextPatientTool(appointments).execute(
        doctorActor,
      );

      const filters = (
        appointmentsService.getAgenda.mock.calls as unknown[][]
      )[0][0] as { doctorId: string; status: string; from: Date };
      expect(filters.doctorId).toBe(DOCTOR_ID);
      expect(filters.status).toBe('confirmed');
      expect(filters.from.getTime()).toBeGreaterThanOrEqual(before);
      expect(result).toMatchObject({
        date: '2099-09-26',
        weekday: 'sábado',
        time: '09:30',
        patient: 'Ana Rojas',
        phone: '+59175550198',
      });
    });

    it('sin citas próximas lo dice', async () => {
      await expect(
        new GetMyNextPatientTool(appointments).execute(doctorActor),
      ).resolves.toMatchObject({ none: true });
    });
  });

  describe('get_my_free_slots', () => {
    const tool = () => new GetMyFreeSlotsTool(appointments);

    it('trae los horarios libres de SU agenda por día, en hora de la clínica', async () => {
      appointmentsService.getAvailabilityRange.mockResolvedValue({
        slotsByDate: {
          '2099-09-26': [
            '2099-09-26T13:00:00.000Z',
            '2099-09-26T13:30:00.000Z',
          ],
          '2099-09-27': [],
        },
      });

      const result = await tool().execute(doctorActor, {
        from: '2099-09-26',
        days: 2,
      });

      expect(appointmentsService.getAvailabilityRange).toHaveBeenCalledWith(
        DOCTOR_ID,
        '2099-09-26',
        2,
      );
      expect(result).toEqual({
        from: '2099-09-26',
        days: 2,
        byDay: [
          {
            date: '2099-09-26',
            weekday: 'sábado',
            free: 2,
            slots: ['09:00', '09:30'],
          },
          { date: '2099-09-27', weekday: 'domingo', free: 0, slots: [] },
        ],
        note: expect.stringContaining('fuera de ese horario') as unknown,
      });
    });

    it('sin argumentos mira hoy y 2 días más, y muestra hasta 24 horarios por día', async () => {
      const today = clinicDate(new Date());
      appointmentsService.getAvailabilityRange.mockResolvedValue({
        slotsByDate: {
          [today]: Array.from({ length: 30 }, () => '2099-09-26T13:00:00.000Z'),
        },
      });

      const result = (await tool().execute(doctorActor, {})) as {
        byDay: { free: number; slots: string[] }[];
      };

      expect(appointmentsService.getAvailabilityRange).toHaveBeenCalledWith(
        DOCTOR_ID,
        today,
        3,
      );
      expect(result.byDay[0].free).toBe(30);
      expect(result.byDay[0].slots).toHaveLength(24);
    });
  });

  describe('agenda_change_link', () => {
    const tool = () => new AgendaChangeLinkTool();
    const run = (
      args: { date?: string },
      context = WEB_SESSION,
    ): Promise<ToolOutputWithLinks> =>
      tool().execute(
        doctorActor,
        args,
        context,
      ) as Promise<ToolOutputWithLinks>;

    it('no lee ni guarda nada: deja el link a la agenda de ese día y la respuesta ya escrita', async () => {
      const result = await run({ date: '2099-09-26' });

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.links).toEqual([
        {
          label: 'Abrir la agenda',
          url: 'http://localhost:4200/dashboard/agenda?dia=2099-09-26',
        },
      ]);
      expect(result.attachments).toEqual([]);
      expect(result.finalReply).toBe(
        'Eso se hace en tu agenda del panel: desde aquí solo puedo consultar. Te dejo el link abajo.',
      );
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
      expect(appointmentsService.getAvailabilityRange).not.toHaveBeenCalled();
    });

    it('sin día abre la agenda como esté', async () => {
      const result = await run({});

      expect(result.links[0].url).toBe(
        'http://localhost:4200/dashboard/agenda',
      );
    });

    it('responde igual por WhatsApp, con el número vinculado o solo el del perfil', async () => {
      for (const context of [WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        const result = await run({ date: '2099-09-26' }, context);

        expect(result.links).toHaveLength(1);
        expect(result.finalReply).toContain('solo puedo consultar');
      }
    });

    it.each([
      ['en', 'Open the schedule', 'I can only look things up'],
      ['pt', 'Abrir a agenda', 'só posso consultar'],
    ] as const)(
      'en %s el botón y la respuesta van en ese idioma',
      async (locale, label, reply) => {
        const result = await run({}, { ...WEB_SESSION, locale });

        expect(result.links[0].label).toBe(label);
        expect(result.finalReply).toContain(reply);
      },
    );

    it('al modelo no le llega ningún dato de pacientes ni la dirección', async () => {
      const result = await run({ date: '2099-09-26' });

      expect(result.data).toEqual({ answered: true });
    });

    it('la descripción nombra los cambios que cubre, para que el modelo la elija', () => {
      for (const intent of [
        'agendar',
        'reprogramar',
        'cancelar',
        'no asistió',
        'reservar un horario',
      ]) {
        expect(tool().description).toContain(intent);
      }
    });
  });

  describe('lo que ve el modelo de una cita', () => {
    it('un invitado de la web se nombra con lo que dejó al reservar', () => {
      expect(
        patientName(
          agendaAppointment({
            at: new Date(),
            patientId: null,
            guestFirstName: 'Rosa',
            guestLastName: 'Lima',
          }),
        ),
      ).toBe('Rosa Lima');
    });

    it('un estado que no se conoce se muestra tal cual', () => {
      const view = agendaView(
        agendaAppointment({
          at: new Date('2099-09-26T13:30:00Z'),
          status: 'rescheduled',
        }),
        new Date(),
      );

      expect(view.status).toBe('rescheduled');
    });
  });

  describe('validación de argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it.each([
      ['get_my_agenda', new GetMyAgendaTool(appointments).argsDto],
      ['get_my_free_slots', new GetMyFreeSlotsTool(appointments).argsDto],
    ])('%s no acepta un doctorId', async (_name, dto) => {
      await expect(
        validator.validate(dto, { doctorId: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    it('agenda_change_link solo acepta un día bien escrito, y ningún id', async () => {
      const dto = new AgendaChangeLinkTool().argsDto;

      await expect(
        validator.validate(dto, { date: '2099-09-26' }),
      ).resolves.toMatchObject({ ok: true });
      await expect(validator.validate(dto, {})).resolves.toMatchObject({
        ok: true,
      });
      await expect(
        validator.validate(dto, { date: 'mañana' }),
      ).resolves.toEqual({ ok: false, fields: ['date'] });
      await expect(
        validator.validate(dto, { patientId: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: ['patientId'] });
      await expect(
        validator.validate(dto, { doctorId: 'otro' }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    it('valida el estado, el alcance y el máximo de días', async () => {
      const agenda = new GetMyAgendaTool(appointments).argsDto;

      await expect(
        validator.validate(agenda, { status: 'held' }),
      ).resolves.toEqual({ ok: false, fields: ['status'] });
      await expect(
        validator.validate(agenda, { scope: 'clinic' }),
      ).resolves.toEqual({ ok: false, fields: ['scope'] });
      await expect(
        validator.validate(new GetMyFreeSlotsTool(appointments).argsDto, {
          days: 15,
        }),
      ).resolves.toEqual({ ok: false, fields: ['days'] });
    });
  });
});
