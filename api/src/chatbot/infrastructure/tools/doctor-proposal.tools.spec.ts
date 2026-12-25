import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import type { PatientsService } from '../../../patients/application/patients.service';
import type { TreatmentsService } from '../../../treatments/application/treatments.service';
import {
  ChatActionsService,
  PROPOSAL_UNAVAILABLE,
} from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  agendaAppointment,
  DOCTOR_ID,
  doctorActor,
  OTHER_DOCTOR_ID,
  patientRow,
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
import {
  DOCTOR_PROPOSAL_TOOLS,
  ProposeAppointmentChangeTool,
  ProposeAppointmentTool,
} from './doctor-proposal.tools';

/** Jueves 24 de diciembre de 2026, 11:00 en la clínica. */
const NOW = new Date('2026-12-24T15:00:00Z');
const TODAY = '2026-12-24';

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

describe('propuestas del doctor sobre sus citas', () => {
  const originalEnv = process.env;
  const patientsService = { findAll: jest.fn() };
  const appointmentsService = {
    slotConflict: jest.fn(),
    getDoctorSchedule: jest.fn(),
    getAgenda: jest.fn(),
    createByDoctor: jest.fn(),
    rescheduleByDoctor: jest.fn(),
    cancelByDoctor: jest.fn(),
    markNoShow: jest.fn(),
    undoNoShow: jest.fn(),
  };
  const treatmentsService = { findActive: jest.fn() };
  const patients = patientsService as unknown as PatientsService;
  const appointments = appointmentsService as unknown as AppointmentsService;
  const treatments = treatmentsService as unknown as TreatmentsService;
  let repo: InMemoryChatActionRepository;
  let actions: ChatActionsService;

  const schedule = () =>
    new ProposeAppointmentTool(patients, appointments, treatments, actions);
  const change = () =>
    new ProposeAppointmentChangeTool(patients, appointments, actions);

  /** La tarjeta que dejó la herramienta; falla si devolvió otra cosa. */
  function cardOf(output: unknown): ActionProposalAttachment {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks)
      .attachments[0] as ActionProposalAttachment;
  }

  function expectNothingWritten(): void {
    expect(appointmentsService.createByDoctor).not.toHaveBeenCalled();
    expect(appointmentsService.rescheduleByDoctor).not.toHaveBeenCalled();
    expect(appointmentsService.cancelByDoctor).not.toHaveBeenCalled();
    expect(appointmentsService.markNoShow).not.toHaveBeenCalled();
    expect(appointmentsService.undoNoShow).not.toHaveBeenCalled();
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW });
    jest.clearAllMocks();
    process.env = { ...originalEnv, CHAT_ACTIONS_ENABLED: 'true' };
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    repo = new InMemoryChatActionRepository();
    // Un manejador por tipo: acá solo importa que el tipo exista.
    const handlers: ChatActionHandler[] = CHAT_ACTION_KINDS.map((kind) => ({
      kind,
      execute: jest.fn(),
      manualLink: jest.fn(),
    }));
    actions = new ChatActionsService(repo, handlers, new ChatAuditLogger());
    patientsService.findAll.mockResolvedValue([
      patientRow({ id: 'p-ana', firstName: 'Ana', lastNamePaternal: 'Rojas' }),
      patientRow({
        id: 'p-carla',
        firstName: 'Carla',
        lastNamePaternal: 'Mendoza',
      }),
      patientRow({
        id: 'p-jorge',
        firstName: 'Jorge',
        lastNamePaternal: 'Mendoza',
        assignedDoctorId: OTHER_DOCTOR_ID,
      }),
    ]);
    appointmentsService.slotConflict.mockResolvedValue(null);
    // Martes y jueves de 09:00 a 12:00.
    appointmentsService.getDoctorSchedule.mockResolvedValue([
      { weekday: 2, start: '09:00', end: '12:00' },
      { weekday: 4, start: '09:00', end: '12:00' },
    ]);
    appointmentsService.getAgenda.mockResolvedValue([]);
    treatmentsService.findActive.mockResolvedValue([
      { id: 't-limpieza', name: 'Limpieza dental', estimatedMinutes: 45 },
      { id: 't-resina', name: 'Resina simple', estimatedMinutes: 30 },
      { id: 't-resina-2', name: 'Resina compuesta', estimatedMinutes: 60 },
    ]);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('las 6 herramientas de propuesta están marcadas como tales en la matriz de permisos', () => {
    expect(DOCTOR_PROPOSAL_TOOLS).toHaveLength(6);
    expect(isProposalTool(schedule().name)).toBe(true);
    expect(isProposalTool(change().name)).toBe(true);
  });

  describe.each(NOT_DOCTORS)('%s', (_who, actor) => {
    it('no propone ni consulta nada, aunque la herramienta se ejecute', async () => {
      await expect(
        schedule().execute(
          actor,
          { patient: 'Ana Rojas', date: '2026-12-29', time: '10:30' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      await expect(
        change().execute(
          actor,
          { action: 'cancel', patient: 'Ana Rojas' },
          WEB_SESSION,
        ),
      ).resolves.toEqual({ error: 'not_a_doctor' });
      expect(patientsService.findAll).not.toHaveBeenCalled();
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
      expect(repo.actions).toEqual([]);
    });
  });

  describe('propose_appointment', () => {
    const ARGS = { patient: 'Ana Rojas', date: '2026-12-29', time: '10:30' };

    it('arma la tarjeta con los datos exactos y deja la propuesta pendiente, sin crear la cita', async () => {
      const output = await schedule().execute(doctorActor, ARGS, WEB_SESSION);

      expect(cardOf(output)).toEqual({
        type: 'action',
        actionId: repo.actions[0].id,
        kind: 'appointment_create',
        title: 'Cita nueva',
        lines: [
          { label: 'Paciente', value: 'Ana Rojas' },
          { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
          { label: 'Duración', value: '30 min' },
        ],
        note: 'Se le avisa al paciente si tiene activados los avisos.',
        confirmLabel: 'Agendar cita',
        expiresAt: new Date(NOW.getTime() + 10 * 60_000).toISOString(),
      });
      expect(repo.actions[0]).toMatchObject({
        userId: DOCTOR_ID,
        kind: 'appointment_create',
        patientId: 'p-ana',
        status: 'pending',
        payload: {
          patientId: 'p-ana',
          appointmentDatetime: '2026-12-29T14:30:00.000Z',
          durationMinutes: 30,
        },
        summary: {
          doneMessage: 'Cita agendada: mar, 29 dic, 10:30 · Ana Rojas',
        },
      });
      expect(appointmentsService.slotConflict).toHaveBeenCalledWith(
        DOCTOR_ID,
        new Date('2026-12-29T14:30:00.000Z'),
        30,
      );
      expectNothingWritten();
      // El modelo no recibe ni el id de la propuesta ni el del paciente.
      const seen = JSON.stringify((output as ToolOutputWithLinks).data);
      expect(seen).not.toContain(repo.actions[0].id);
      expect(seen).not.toContain('p-ana');
    });

    it('con un tratamiento usa su duración y lo guarda por id', async () => {
      const output = await schedule().execute(
        doctorActor,
        { ...ARGS, treatment: 'limpieza', notes: '  Trae radiografía  ' },
        WEB_SESSION,
      );

      expect(cardOf(output).lines).toEqual([
        { label: 'Paciente', value: 'Ana Rojas' },
        { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
        { label: 'Duración', value: '45 min' },
        { label: 'Tratamiento', value: 'Limpieza dental' },
        { label: 'Nota', value: 'Trae radiografía' },
      ]);
      expect(repo.actions[0].payload).toEqual({
        patientId: 'p-ana',
        appointmentDatetime: '2026-12-29T14:30:00.000Z',
        durationMinutes: 45,
        treatmentId: 't-limpieza',
        notes: 'Trae radiografía',
      });
    });

    it('la duración que dijo el doctor manda sobre la del tratamiento', async () => {
      await schedule().execute(
        doctorActor,
        { ...ARGS, treatment: 'limpieza', durationMinutes: 20 },
        WEB_SESSION,
      );

      expect(repo.actions[0].payload).toMatchObject({ durationMinutes: 20 });
      expect(appointmentsService.slotConflict).toHaveBeenCalledWith(
        DOCTOR_ID,
        expect.any(Date),
        20,
      );
    });

    it('avisa en la tarjeta cuando queda fuera de su horario de atención', async () => {
      const output = await schedule().execute(
        doctorActor,
        { ...ARGS, time: '18:00' },
        WEB_SESSION,
      );

      expect(cardOf(output).note).toBe(
        'Se le avisa al paciente si tiene activados los avisos. Queda fuera de tu horario de atención.',
      );
      expect(appointmentsService.getDoctorSchedule).toHaveBeenCalledWith(
        DOCTOR_ID,
      );
    });

    it('la tarjeta va en el idioma del doctor', async () => {
      const output = await schedule().execute(
        doctorActor,
        ARGS,
        toolContext({ locale: 'en' }),
      );

      expect(cardOf(output)).toMatchObject({
        title: 'New appointment',
        confirmLabel: 'Schedule appointment',
        lines: [
          { label: 'Patient', value: 'Ana Rojas' },
          { label: 'Date and time' },
          { label: 'Duration', value: '30 min' },
        ],
      });
    });

    describe('paciente sin cita (walkIn)', () => {
      it('se registra hoy, en el múltiplo de 5 anterior a la hora que llegó, y sin aviso', async () => {
        const output = await schedule().execute(
          doctorActor,
          { patient: 'Ana Rojas', date: TODAY, time: '10:57', walkIn: true },
          WEB_SESSION,
        );

        expect(cardOf(output).note).toBe(
          'Paciente sin cita: se registra ahora y no se le envía aviso.',
        );
        expect(repo.actions[0].payload).toEqual({
          patientId: 'p-ana',
          appointmentDatetime: '2026-12-24T14:55:00.000Z',
          durationMinutes: 30,
          walkIn: true,
        });
      });

      it('otro día no es un paciente sin cita', async () => {
        await expect(
          schedule().execute(
            doctorActor,
            { ...ARGS, walkIn: true },
            WEB_SESSION,
          ),
        ).resolves.toMatchObject({ error: 'walk_in_not_today' });
        expect(repo.actions).toEqual([]);
      });
    });

    it.each([
      ['una hora que ya pasó', { date: TODAY, time: '10:00' }, 'past_time'],
      ['el instante actual', { date: TODAY, time: '11:00' }, 'past_time'],
      [
        'un día que no existe',
        { date: '2026-02-30', time: '10:00' },
        'invalid_time',
      ],
      [
        'una hora que no es múltiplo de 5',
        { date: '2026-12-29', time: '10:32' },
        'invalid_time',
      ],
    ])(
      'con %s avisa y no busca al paciente ni propone',
      async (_case, when, error) => {
        await expect(
          schedule().execute(
            doctorActor,
            { patient: 'Ana Rojas', ...when },
            WEB_SESSION,
          ),
        ).resolves.toMatchObject({ error });
        expect(patientsService.findAll).not.toHaveBeenCalled();
        expect(repo.actions).toEqual([]);
      },
    );

    it.each([
      ['appointment', 'slot_taken'],
      ['block', 'slot_reserved'],
    ])(
      'si el horario choca con %s lo dice antes de mostrar una tarjeta',
      async (conflict, error) => {
        appointmentsService.slotConflict.mockResolvedValue(conflict);

        await expect(
          schedule().execute(doctorActor, ARGS, WEB_SESSION),
        ).resolves.toMatchObject({ error });
        expect(repo.actions).toEqual([]);
      },
    );

    it('si dos pacientes coinciden devuelve los candidatos y no propone', async () => {
      const output = await schedule().execute(
        doctorActor,
        { ...ARGS, patient: 'Mendoza' },
        WEB_SESSION,
      );

      expect(output).toMatchObject({
        ambiguous: true,
        candidates: [{ name: 'Carla Mendoza' }, { name: 'Jorge Mendoza' }],
      });
      expect(repo.actions).toEqual([]);
    });

    it('si el paciente no tiene ficha da el botón para registrarlo y no propone', async () => {
      const output = await schedule().execute(
        doctorActor,
        { ...ARGS, patient: 'Rodrigo Paz' },
        WEB_SESSION,
      );

      expect(output).toBeInstanceOf(ToolOutputWithLinks);
      expect((output as ToolOutputWithLinks).attachments).toEqual([]);
      expect((output as ToolOutputWithLinks).links[0].url).toBe(
        'http://localhost:4200/dashboard/pacientes/nuevo',
      );
      expect(repo.actions).toEqual([]);
      expect(appointmentsService.slotConflict).not.toHaveBeenCalled();
    });

    it.each([
      ['implante', { error: 'treatment_not_found' }],
      ['resina', { ambiguousTreatment: true }],
    ])(
      'con el tratamiento "%s" pregunta antes de proponer',
      async (treatment, expected) => {
        await expect(
          schedule().execute(doctorActor, { ...ARGS, treatment }, WEB_SESSION),
        ).resolves.toMatchObject(expected);
        expect(repo.actions).toEqual([]);
      },
    );

    it('por WhatsApp no queda ninguna propuesta, aunque la herramienta llegue a ejecutarse', async () => {
      await expect(
        schedule().execute(doctorActor, ARGS, WHATSAPP_LINKED),
      ).resolves.toBe(PROPOSAL_UNAVAILABLE);
      expect(repo.actions).toEqual([]);
    });
  });

  describe('propose_appointment_change', () => {
    const upcoming = agendaAppointment({
      id: 'appt-ana',
      at: new Date('2026-12-29T14:30:00Z'),
      treatmentName: 'Limpieza dental',
    });

    describe('reprogramar', () => {
      beforeEach(() => {
        appointmentsService.getAgenda.mockResolvedValue([upcoming]);
      });

      it('busca la cita en SU agenda desde hoy y propone el horario nuevo', async () => {
        const output = await change().execute(
          doctorActor,
          {
            action: 'reschedule',
            patient: 'ana',
            newDate: '2026-12-31',
            newTime: '09:00',
          },
          WEB_SESSION,
        );

        expect(appointmentsService.getAgenda).toHaveBeenCalledWith({
          doctorId: DOCTOR_ID,
          status: 'confirmed',
          from: new Date('2026-12-24T04:00:00.000Z'),
          to: new Date('2027-06-22T04:00:00.000Z'),
        });
        expect(cardOf(output)).toMatchObject({
          kind: 'appointment_reschedule',
          title: 'Cambio de horario',
          lines: [
            { label: 'Paciente', value: 'Ana Rojas' },
            { label: 'Cita actual', value: 'martes, 29 de diciembre, 10:30' },
            { label: 'Nuevo horario', value: 'jueves, 31 de diciembre, 09:00' },
          ],
          note: 'Se le avisa al paciente si tiene activados los avisos.',
          confirmLabel: 'Reprogramar cita',
        });
        expect(repo.actions[0]).toMatchObject({
          kind: 'appointment_reschedule',
          patientId: 'p-ana',
          payload: {
            appointmentId: 'appt-ana',
            expectedDatetime: '2026-12-29T14:30:00.000Z',
            appointmentDatetime: '2026-12-31T13:00:00.000Z',
            durationMinutes: 30,
          },
          summary: {
            doneMessage: 'Cita reprogramada: jue, 31 dic, 09:00 · Ana Rojas',
          },
        });
        // El choque no cuenta a la propia cita que se mueve.
        expect(appointmentsService.slotConflict).toHaveBeenCalledWith(
          DOCTOR_ID,
          new Date('2026-12-31T13:00:00.000Z'),
          30,
          'appt-ana',
        );
        expectNothingWritten();
        // Ni el id de la cita ni el de la propuesta llegan al modelo.
        const seen = JSON.stringify((output as ToolOutputWithLinks).data);
        expect(seen).not.toContain('appt-ana');
      });

      it('con solo la hora nueva conserva el día, y con solo el día conserva la hora', async () => {
        await change().execute(
          doctorActor,
          { action: 'reschedule', patient: 'ana', newTime: '11:15' },
          WEB_SESSION,
        );
        await change().execute(
          doctorActor,
          { action: 'reschedule', patient: 'ana', newDate: '2026-12-30' },
          WEB_SESSION,
        );

        expect(
          repo.actions.map((a) => a.payload?.['appointmentDatetime']),
        ).toEqual(['2026-12-29T15:15:00.000Z', '2026-12-30T14:30:00.000Z']);
      });

      it('si cambia la duración, la tarjeta la muestra', async () => {
        const output = await change().execute(
          doctorActor,
          {
            action: 'reschedule',
            patient: 'ana',
            newTime: '11:00',
            durationMinutes: 60,
          },
          WEB_SESSION,
        );

        expect(cardOf(output).lines).toContainEqual({
          label: 'Duración',
          value: '60 min',
        });
        expect(repo.actions[0].payload).toMatchObject({ durationMinutes: 60 });
      });

      it.each([
        ['sin horario nuevo', {}, 'new_time_required'],
        [
          'a una hora que ya pasó',
          { newDate: TODAY, newTime: '09:00' },
          'past_time',
        ],
        ['a un día que no existe', { newDate: '2026-02-31' }, 'invalid_time'],
        [
          'a una hora que no es múltiplo de 5',
          { newTime: '10:03' },
          'invalid_time',
        ],
      ])('%s avisa y no propone', async (_case, extra, error) => {
        await expect(
          change().execute(
            doctorActor,
            { action: 'reschedule', patient: 'ana', ...extra },
            WEB_SESSION,
          ),
        ).resolves.toMatchObject({ error });
        expect(repo.actions).toEqual([]);
      });

      it.each([
        ['appointment', 'slot_taken'],
        ['block', 'slot_reserved'],
      ])(
        'si el horario nuevo choca con %s lo dice antes',
        async (conflict, error) => {
          appointmentsService.slotConflict.mockResolvedValue(conflict);

          await expect(
            change().execute(
              doctorActor,
              { action: 'reschedule', patient: 'ana', newTime: '11:00' },
              WEB_SESSION,
            ),
          ).resolves.toMatchObject({ error });
          expect(repo.actions).toEqual([]);
        },
      );
    });

    describe('cancelar', () => {
      it('propone cancelar con el motivo y dice que el horario queda libre', async () => {
        appointmentsService.getAgenda.mockResolvedValue([upcoming]);

        const output = await change().execute(
          doctorActor,
          { action: 'cancel', patient: 'Ana Rojas', reason: ' Viaja ' },
          WEB_SESSION,
        );

        expect(cardOf(output)).toMatchObject({
          kind: 'appointment_cancel',
          title: 'Cancelar una cita',
          lines: [
            { label: 'Paciente', value: 'Ana Rojas' },
            { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
            { label: 'Tratamiento', value: 'Limpieza dental' },
            { label: 'Motivo', value: 'Viaja' },
          ],
          note: 'El horario queda libre. Se le avisa al paciente si tiene activados los avisos.',
          confirmLabel: 'Cancelar cita',
        });
        expect(repo.actions[0].payload).toEqual({
          appointmentId: 'appt-ana',
          expectedDatetime: '2026-12-29T14:30:00.000Z',
          reason: 'Viaja',
        });
        expectNothingWritten();
      });

      it('una consulta reservada y pagada por la web avisa que no se devuelve el pago', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          agendaAppointment({
            id: 'appt-web',
            at: new Date('2026-12-29T14:30:00Z'),
            patientId: null,
            guestFirstName: 'Rosa',
            guestLastName: 'Lima',
            source: 'public_web',
          }),
        ]);

        const output = await change().execute(
          doctorActor,
          { action: 'cancel', patient: 'rosa lima' },
          WEB_SESSION,
        );

        expect(cardOf(output)).toMatchObject({
          lines: [
            { label: 'Paciente', value: 'Rosa Lima' },
            { label: 'Día y hora', value: 'martes, 29 de diciembre, 10:30' },
          ],
          note: 'Es una consulta reservada y pagada por la web: cancelarla no devuelve el pago.',
        });
        // Sin ficha: la propuesta no queda atada a ningún paciente.
        expect(repo.actions[0].patientId).toBeNull();
      });

      it('si el paciente tiene dos citas las muestra y pregunta cuál', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          upcoming,
          agendaAppointment({
            id: 'appt-ana-2',
            at: new Date('2027-01-05T14:30:00Z'),
          }),
        ]);

        const output = await change().execute(
          doctorActor,
          { action: 'cancel', patient: 'Ana Rojas' },
          WEB_SESSION,
        );

        expect(output).toMatchObject({
          ambiguous: true,
          appointments: [
            { date: '2026-12-29', time: '10:30', patient: 'Ana Rojas' },
            { date: '2027-01-05', time: '10:30', patient: 'Ana Rojas' },
          ],
        });
        expect(JSON.stringify(output)).not.toContain('appt-ana');
        expect(repo.actions).toEqual([]);
      });

      it('con el día (y la hora) elige entre varias', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          upcoming,
          agendaAppointment({
            id: 'appt-ana-tarde',
            at: new Date('2026-12-29T20:00:00Z'),
          }),
          agendaAppointment({
            id: 'appt-ana-enero',
            at: new Date('2027-01-05T14:30:00Z'),
          }),
        ]);

        await change().execute(
          doctorActor,
          { action: 'cancel', patient: 'Ana Rojas', date: '2027-01-05' },
          WEB_SESSION,
        );
        await change().execute(
          doctorActor,
          {
            action: 'cancel',
            patient: 'Ana Rojas',
            date: '2026-12-29',
            time: '16:00',
          },
          WEB_SESSION,
        );

        expect(repo.actions.map((a) => a.payload?.['appointmentId'])).toEqual([
          'appt-ana-enero',
          'appt-ana-tarde',
        ]);
      });

      it('si no tiene una cita de ese paciente lo dice', async () => {
        appointmentsService.getAgenda.mockResolvedValue([upcoming]);

        await expect(
          change().execute(
            doctorActor,
            { action: 'cancel', patient: 'Carla Mendoza' },
            WEB_SESSION,
          ),
        ).resolves.toMatchObject({ error: 'appointment_not_found' });
        expect(repo.actions).toEqual([]);
      });

      it('el motivo solo vale para cancelar', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          agendaAppointment({ at: new Date('2026-12-22T14:30:00Z') }),
        ]);

        const output = await change().execute(
          doctorActor,
          { action: 'no_show', patient: 'Ana Rojas', reason: 'Se olvidó' },
          WEB_SESSION,
        );

        expect(cardOf(output).lines).not.toContainEqual(
          expect.objectContaining({ label: 'Motivo' }),
        );
        expect(repo.actions[0].payload).not.toHaveProperty('reason');
      });
    });

    describe('asistencia', () => {
      const past = [
        agendaAppointment({
          id: 'appt-vieja',
          at: new Date('2026-12-10T14:30:00Z'),
        }),
        agendaAppointment({
          id: 'appt-reciente',
          at: new Date('2026-12-22T14:30:00Z'),
        }),
      ];

      it('«no asistió» busca citas confirmadas ya pasadas (últimos 60 días) y toma la más reciente', async () => {
        appointmentsService.getAgenda.mockResolvedValue(past);

        const output = await change().execute(
          doctorActor,
          { action: 'no_show', patient: 'Ana Rojas' },
          WEB_SESSION,
        );

        expect(appointmentsService.getAgenda).toHaveBeenCalledWith({
          doctorId: DOCTOR_ID,
          status: 'confirmed',
          from: new Date('2026-10-25T04:00:00.000Z'),
          to: NOW,
        });
        expect(cardOf(output)).toMatchObject({
          kind: 'appointment_no_show',
          title: 'No asistió a su cita',
          lines: [
            { label: 'Paciente', value: 'Ana Rojas' },
            { label: 'Día y hora', value: 'martes, 22 de diciembre, 10:30' },
          ],
          note: 'Deja de contar como visita del paciente.',
          confirmLabel: 'Marcar que no asistió',
        });
        expect(repo.actions[0].payload).toEqual({
          appointmentId: 'appt-reciente',
          expectedDatetime: '2026-12-22T14:30:00.000Z',
        });
      });

      it('con el día, marca esa y no la más reciente', async () => {
        appointmentsService.getAgenda.mockResolvedValue(past);

        await change().execute(
          doctorActor,
          { action: 'no_show', patient: 'Ana Rojas', date: '2026-12-10' },
          WEB_SESSION,
        );

        expect(repo.actions[0].payload).toMatchObject({
          appointmentId: 'appt-vieja',
        });
      });

      it('si el nombre coincide con dos pacientes distintos no elige: pregunta', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          agendaAppointment({
            id: 'appt-carla',
            at: new Date('2026-12-10T14:30:00Z'),
            patientId: 'p-carla',
            firstName: 'Carla',
            lastName: 'Mendoza',
          }),
          agendaAppointment({
            id: 'appt-jorge',
            at: new Date('2026-12-22T14:30:00Z'),
            patientId: 'p-jorge',
            firstName: 'Jorge',
            lastName: 'Mendoza',
          }),
        ]);

        const output = await change().execute(
          doctorActor,
          { action: 'no_show', patient: 'Mendoza' },
          WEB_SESSION,
        );

        expect(output).toMatchObject({
          ambiguous: true,
          appointments: [
            { patient: 'Carla Mendoza' },
            { patient: 'Jorge Mendoza' },
          ],
        });
        expect(repo.actions).toEqual([]);
      });

      it('deshacer «no asistió» busca entre las marcadas así', async () => {
        appointmentsService.getAgenda.mockResolvedValue([
          agendaAppointment({
            id: 'appt-falta',
            at: new Date('2026-12-22T14:30:00Z'),
            status: 'no_show',
          }),
        ]);

        const output = await change().execute(
          doctorActor,
          { action: 'undo_no_show', patient: 'Ana Rojas' },
          WEB_SESSION,
        );

        expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
          expect.objectContaining({ doctorId: DOCTOR_ID, status: 'no_show' }),
        );
        expect(cardOf(output)).toMatchObject({
          kind: 'appointment_undo_no_show',
          note: 'La cita vuelve a contar como confirmada.',
          confirmLabel: 'Deshacer «No asistió»',
        });
      });

      it.each([
        ['no_show', 'ya pasada'],
        ['undo_no_show', 'No asistió'],
      ] as const)(
        'sin una cita para "%s" explica por qué',
        async (action, hint) => {
          const output = await change().execute(
            doctorActor,
            { action, patient: 'Ana Rojas' },
            WEB_SESSION,
          );

          expect(output).toEqual({
            error: 'appointment_not_found',
            note: expect.stringContaining(hint) as unknown,
          });
        },
      );
    });

    it('solo mira la agenda del doctor que pregunta: nunca recibe otro doctorId', async () => {
      await change().execute(
        doctorActor,
        { action: 'cancel', patient: 'Ana Rojas' },
        WEB_SESSION,
      );

      for (const [filters] of appointmentsService.getAgenda.mock.calls as [
        { doctorId: string },
      ][]) {
        expect(filters.doctorId).toBe(DOCTOR_ID);
      }
    });

    it('por WhatsApp no queda ninguna propuesta', async () => {
      appointmentsService.getAgenda.mockResolvedValue([upcoming]);

      await expect(
        change().execute(
          doctorActor,
          { action: 'cancel', patient: 'Ana Rojas' },
          WHATSAPP_LINKED,
        ),
      ).resolves.toBe(PROPOSAL_UNAVAILABLE);
      expect(repo.actions).toEqual([]);
    });
  });

  describe('validación de argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it.each([
      ['appointmentId', 'appt-1'],
      ['patientId', 'p-otro'],
      ['doctorId', 'doctor-2'],
    ])('ninguna propuesta acepta un %s', async (field, value) => {
      await expect(
        validator.validate(schedule().argsDto, {
          patient: 'Ana',
          date: '2026-12-29',
          time: '10:30',
          [field]: value,
        }),
      ).resolves.toEqual({ ok: false, fields: [field] });
      await expect(
        validator.validate(change().argsDto, {
          action: 'cancel',
          patient: 'Ana',
          [field]: value,
        }),
      ).resolves.toEqual({ ok: false, fields: [field] });
    });

    it('valida fecha, hora, duración y el tipo de cambio', async () => {
      await expect(
        validator.validate(schedule().argsDto, {
          patient: 'Ana',
          date: 'mañana',
          time: '10 am',
          durationMinutes: 3,
        }),
      ).resolves.toEqual({
        ok: false,
        fields: ['date', 'time', 'durationMinutes'],
      });
      await expect(
        validator.validate(change().argsDto, {
          action: 'delete',
          patient: 'Ana',
        }),
      ).resolves.toEqual({ ok: false, fields: ['action'] });
    });
  });
});
