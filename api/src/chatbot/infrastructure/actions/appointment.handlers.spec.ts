import { ConflictException, NotFoundException } from '@nestjs/common';
import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import {
  agendaAppointment,
  DOCTOR_ID,
} from '../../application/testing/doctor-fixtures';
import { CHAT_ACTION_KINDS } from '../../domain/ChatAction';
import { InvalidActionPayloadError } from '../../domain/ChatActionHandler';
import type {
  ChatActionExecution,
  ChatActionHandler,
} from '../../domain/ChatActionHandler';
import {
  APPOINTMENT_ACTION_HANDLERS,
  AppointmentCancelHandler,
  AppointmentCreateHandler,
  AppointmentNoShowHandler,
  AppointmentRescheduleHandler,
  AppointmentUndoNoShowHandler,
  TimeBlockCreateHandler,
  TimeBlockDeleteHandler,
} from './appointment.handlers';

const EXECUTION: ChatActionExecution = {
  userId: DOCTOR_ID,
  authUserId: 'auth-1',
  locale: 'es',
};
const AT = '2026-12-29T14:30:00.000Z';
const AGENDA = 'http://localhost:4200/dashboard/agenda';

describe('manejadores de las propuestas sobre la agenda', () => {
  const service = {
    createByDoctor: jest.fn(),
    getOwnAppointment: jest.fn(),
    rescheduleByDoctor: jest.fn(),
    cancelByDoctor: jest.fn(),
    markNoShow: jest.fn(),
    undoNoShow: jest.fn(),
    createTimeBlock: jest.fn(),
    deleteTimeBlock: jest.fn(),
  };
  const appointments = service as unknown as AppointmentsService;
  const current = agendaAppointment({ id: 'appt-1', at: new Date(AT) });

  beforeEach(() => {
    jest.clearAllMocks();
    service.getOwnAppointment.mockResolvedValue(current);
  });

  describe('el botón para hacerlo a mano si no se pudo guardar', () => {
    const DAY = `${AGENDA}?dia=2026-12-29`;

    it.each([
      [AppointmentCreateHandler, { appointmentDatetime: AT }],
      [AppointmentRescheduleHandler, { expectedDatetime: AT }],
      [AppointmentCancelHandler, { expectedDatetime: AT }],
      [AppointmentNoShowHandler, { expectedDatetime: AT }],
      [AppointmentUndoNoShowHandler, { expectedDatetime: AT }],
      [TimeBlockCreateHandler, { startsAt: AT }],
    ])('%p lleva a la agenda en el día de la propuesta', (Handler, payload) => {
      expect(new Handler(appointments).manualLink('es', payload)).toEqual({
        label: 'Abrir la agenda',
        url: DAY,
      });
    });

    it('reprogramar lleva al día donde la cita está hoy, no al nuevo', () => {
      const link = new AppointmentRescheduleHandler(appointments).manualLink(
        'es',
        {
          expectedDatetime: AT,
          appointmentDatetime: '2027-01-05T14:30:00.000Z',
        },
      );

      expect(link.url).toBe(DAY);
    });

    it.each([
      ['sin datos (ya se borraron)', null],
      ['sin ese campo', {}],
      ['con una fecha que no lo es', { appointmentDatetime: 'mañana' }],
      ['con otro tipo de dato', { appointmentDatetime: 20261229 }],
    ])('%s lleva a la agenda de hoy, sin fallar', (_case, payload) => {
      expect(
        new AppointmentCreateHandler(appointments).manualLink('es', payload),
      ).toEqual({ label: 'Abrir la agenda', url: AGENDA });
    });

    it('liberar un horario lleva a la agenda', () => {
      expect(new TimeBlockDeleteHandler(appointments).manualLink('pt')).toEqual(
        { label: 'Abrir a agenda', url: AGENDA },
      );
    });

    it('nunca lleva un id en la dirección', () => {
      const link = new AppointmentCancelHandler(appointments).manualLink('es', {
        appointmentId: 'appt-1',
        expectedDatetime: AT,
      });

      expect(link.url).not.toContain('appt-1');
    });
  });

  it('hay un manejador por cada tipo de propuesta sobre la agenda', () => {
    const kinds = APPOINTMENT_ACTION_HANDLERS.map(
      (Handler) => new Handler(appointments).kind,
    );

    expect(kinds.toSorted((a, b) => a.localeCompare(b))).toEqual(
      CHAT_ACTION_KINDS.filter(
        (kind) =>
          kind.startsWith('appointment_') || kind.startsWith('time_block_'),
      ).toSorted((a, b) => a.localeCompare(b)),
    );
  });

  describe('agendar', () => {
    const handler = new AppointmentCreateHandler(appointments);

    it('crea la cita con el servicio del panel, para el doctor que confirma', async () => {
      service.createByDoctor.mockResolvedValue(
        agendaAppointment({ id: 'appt-nueva', at: new Date(AT) }),
      );

      const result = await handler.execute(EXECUTION, {
        patientId: 'p-ana',
        appointmentDatetime: AT,
        durationMinutes: 45,
        treatmentId: 't-limpieza',
        notes: 'Trae radiografía',
        // Aunque el payload trajera otro doctor, no se usa.
        doctorId: 'doctor-2',
      });

      expect(service.createByDoctor).toHaveBeenCalledWith(DOCTOR_ID, {
        patientId: 'p-ana',
        appointmentDatetime: AT,
        durationMinutes: 45,
        treatmentId: 't-limpieza',
        notes: 'Trae radiografía',
        walkIn: false,
      });
      expect(result).toEqual({
        ref: 'appt-nueva',
        links: [
          {
            label: 'Ver en la agenda',
            url: `${AGENDA}?dia=2026-12-29&cita=appt-nueva`,
          },
        ],
      });
    });

    it('un paciente sin cita se registra como tal', async () => {
      service.createByDoctor.mockResolvedValue(current);

      await handler.execute(EXECUTION, {
        patientId: 'p-ana',
        appointmentDatetime: AT,
        durationMinutes: 30,
        walkIn: true,
      });

      expect(service.createByDoctor).toHaveBeenCalledWith(
        DOCTOR_ID,
        expect.objectContaining({ walkIn: true, treatmentId: undefined }),
      );
    });

    it.each([
      ['sin paciente', { appointmentDatetime: AT, durationMinutes: 30 }],
      [
        'con una fecha inválida',
        {
          patientId: 'p-ana',
          appointmentDatetime: 'mañana',
          durationMinutes: 30,
        },
      ],
      [
        'con una duración que no es un entero',
        { patientId: 'p-ana', appointmentDatetime: AT, durationMinutes: '30' },
      ],
    ])('un payload %s no llega al servicio', async (_case, payload) => {
      await expect(handler.execute(EXECUTION, payload)).rejects.toBeInstanceOf(
        InvalidActionPayloadError,
      );
      expect(service.createByDoctor).not.toHaveBeenCalled();
    });

    it('deja pasar el rechazo del servicio (horario ocupado)', async () => {
      service.createByDoctor.mockRejectedValue(
        new ConflictException('Ya tienes una cita en ese horario'),
      );

      await expect(
        handler.execute(EXECUTION, {
          patientId: 'p-ana',
          appointmentDatetime: AT,
          durationMinutes: 30,
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('cambios sobre una cita que ya existe', () => {
    const PAYLOAD = { appointmentId: 'appt-1', expectedDatetime: AT };
    const moved = agendaAppointment({
      id: 'appt-1',
      at: new Date('2026-12-31T13:00:00.000Z'),
    });

    it('reprogramar mueve SU cita y el botón la abre en su día nuevo', async () => {
      service.rescheduleByDoctor.mockResolvedValue(moved);

      const result = await new AppointmentRescheduleHandler(
        appointments,
      ).execute(EXECUTION, {
        ...PAYLOAD,
        appointmentDatetime: '2026-12-31T13:00:00.000Z',
        durationMinutes: 30,
      });

      expect(service.getOwnAppointment).toHaveBeenCalledWith(
        DOCTOR_ID,
        'appt-1',
      );
      expect(service.rescheduleByDoctor).toHaveBeenCalledWith(
        DOCTOR_ID,
        'appt-1',
        {
          appointmentDatetime: '2026-12-31T13:00:00.000Z',
          durationMinutes: 30,
        },
      );
      expect(result).toEqual({
        ref: 'appt-1',
        links: [
          {
            label: 'Ver en la agenda',
            url: `${AGENDA}?dia=2026-12-31&cita=appt-1`,
          },
        ],
      });
    });

    it('cancelar pasa el motivo y el botón lleva al día (la cita ya no se lista)', async () => {
      service.cancelByDoctor.mockResolvedValue(current);

      const result = await new AppointmentCancelHandler(appointments).execute(
        EXECUTION,
        { ...PAYLOAD, reason: 'Viaja' },
      );

      expect(service.cancelByDoctor).toHaveBeenCalledWith(
        DOCTOR_ID,
        'appt-1',
        'Viaja',
      );
      expect(result).toEqual({
        ref: 'appt-1',
        links: [{ label: 'Abrir la agenda', url: `${AGENDA}?dia=2026-12-29` }],
      });
    });

    it('cancelar sin motivo también vale', async () => {
      service.cancelByDoctor.mockResolvedValue(current);

      await new AppointmentCancelHandler(appointments).execute(
        EXECUTION,
        PAYLOAD,
      );

      expect(service.cancelByDoctor).toHaveBeenCalledWith(
        DOCTOR_ID,
        'appt-1',
        undefined,
      );
    });

    it('«no asistió» y deshacerlo llaman a su método del servicio', async () => {
      service.markNoShow.mockResolvedValue(current);
      service.undoNoShow.mockResolvedValue(current);

      const marked = await new AppointmentNoShowHandler(appointments).execute(
        EXECUTION,
        PAYLOAD,
      );
      await new AppointmentUndoNoShowHandler(appointments).execute(
        EXECUTION,
        PAYLOAD,
      );

      expect(service.markNoShow).toHaveBeenCalledWith(DOCTOR_ID, 'appt-1');
      expect(service.undoNoShow).toHaveBeenCalledWith(DOCTOR_ID, 'appt-1');
      expect(marked.links[0].url).toBe(`${AGENDA}?dia=2026-12-29&cita=appt-1`);
    });

    const handlers: [string, ChatActionHandler, jest.Mock][] = [
      [
        'reprogramar',
        new AppointmentRescheduleHandler(appointments),
        service.rescheduleByDoctor,
      ],
      [
        'cancelar',
        new AppointmentCancelHandler(appointments),
        service.cancelByDoctor,
      ],
      [
        'no asistió',
        new AppointmentNoShowHandler(appointments),
        service.markNoShow,
      ],
      [
        'deshacer no asistió',
        new AppointmentUndoNoShowHandler(appointments),
        service.undoNoShow,
      ],
    ];

    describe.each(handlers)('%s', (_name, handler, method) => {
      const payload = {
        ...PAYLOAD,
        appointmentDatetime: '2026-12-31T13:00:00.000Z',
        durationMinutes: 30,
      };

      it('si alguien movió la cita después de la propuesta, no la toca', async () => {
        service.getOwnAppointment.mockResolvedValue(moved);

        await expect(handler.execute(EXECUTION, payload)).rejects.toThrow(
          'La cita cambió mientras tanto',
        );
        await expect(
          handler.execute(EXECUTION, payload),
        ).rejects.toBeInstanceOf(ConflictException);
        expect(method).not.toHaveBeenCalled();
      });

      it('la cita de otro doctor no existe para quien confirma', async () => {
        service.getOwnAppointment.mockRejectedValue(
          new NotFoundException('Cita no encontrada'),
        );

        await expect(
          handler.execute(EXECUTION, payload),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(method).not.toHaveBeenCalled();
      });

      it('un payload sin la cita o sin su horario esperado no consulta nada', async () => {
        await expect(
          handler.execute(EXECUTION, { expectedDatetime: AT }),
        ).rejects.toBeInstanceOf(InvalidActionPayloadError);
        await expect(
          handler.execute(EXECUTION, { appointmentId: 'appt-1' }),
        ).rejects.toBeInstanceOf(InvalidActionPayloadError);
        expect(service.getOwnAppointment).not.toHaveBeenCalled();
        expect(method).not.toHaveBeenCalled();
      });
    });

    it('reprogramar con un horario nuevo inválido no llega al servicio', async () => {
      await expect(
        new AppointmentRescheduleHandler(appointments).execute(EXECUTION, {
          ...PAYLOAD,
          appointmentDatetime: 'pronto',
          durationMinutes: 30,
        }),
      ).rejects.toBeInstanceOf(InvalidActionPayloadError);
      expect(service.rescheduleByDoctor).not.toHaveBeenCalled();
    });
  });

  describe('horarios reservados', () => {
    it('reservar crea el horario del doctor que confirma y el botón abre ese día', async () => {
      service.createTimeBlock.mockResolvedValue({
        id: 'block-1',
        doctorId: DOCTOR_ID,
        startsAt: new Date('2026-12-29T18:00:00.000Z'),
        endsAt: new Date('2026-12-29T20:00:00.000Z'),
        reason: 'Curso',
      });

      const result = await new TimeBlockCreateHandler(appointments).execute(
        { ...EXECUTION, locale: 'en' },
        {
          startsAt: '2026-12-29T18:00:00.000Z',
          endsAt: '2026-12-29T20:00:00.000Z',
          reason: 'Curso',
        },
      );

      expect(service.createTimeBlock).toHaveBeenCalledWith(DOCTOR_ID, {
        startsAt: '2026-12-29T18:00:00.000Z',
        endsAt: '2026-12-29T20:00:00.000Z',
        reason: 'Curso',
      });
      expect(result).toEqual({
        ref: 'block-1',
        links: [
          { label: 'Open the schedule', url: `${AGENDA}?dia=2026-12-29` },
        ],
      });
    });

    it('reservar con un rango inválido no llega al servicio', async () => {
      await expect(
        new TimeBlockCreateHandler(appointments).execute(EXECUTION, {
          startsAt: '2026-12-29T18:00:00.000Z',
          endsAt: 'nunca',
        }),
      ).rejects.toBeInstanceOf(InvalidActionPayloadError);
      expect(service.createTimeBlock).not.toHaveBeenCalled();
    });

    it('liberar quita SU reserva', async () => {
      service.deleteTimeBlock.mockResolvedValue(undefined);

      const result = await new TimeBlockDeleteHandler(appointments).execute(
        EXECUTION,
        { blockId: 'block-1' },
      );

      expect(service.deleteTimeBlock).toHaveBeenCalledWith(
        DOCTOR_ID,
        'block-1',
      );
      expect(result).toEqual({
        ref: 'block-1',
        links: [{ label: 'Abrir la agenda', url: AGENDA }],
      });
    });

    it('la reserva de otro doctor da el 404 del servicio, y sin id no se intenta', async () => {
      service.deleteTimeBlock.mockRejectedValue(
        new NotFoundException('Horario reservado no encontrado'),
      );
      const handler = new TimeBlockDeleteHandler(appointments);

      await expect(
        handler.execute(EXECUTION, { blockId: 'block-ajeno' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      await expect(handler.execute(EXECUTION, {})).rejects.toBeInstanceOf(
        InvalidActionPayloadError,
      );
      expect(service.deleteTimeBlock).toHaveBeenCalledTimes(1);
    });
  });
});
