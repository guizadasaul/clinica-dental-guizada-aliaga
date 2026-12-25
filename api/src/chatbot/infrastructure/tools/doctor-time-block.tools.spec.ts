import { Logger } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import type { AppointmentsService } from '../../../appointments/application/appointments.service';
import {
  ChatActionsService,
  PROPOSAL_UNAVAILABLE,
} from '../../application/chat-actions.service';
import { ChatAuditLogger } from '../../application/chat-audit.logger';
import {
  agendaAppointment,
  DOCTOR_ID,
  doctorActor,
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
  DOCTOR_TIME_BLOCK_TOOLS,
  ProposeTimeBlockTool,
} from './doctor-time-block.tools';

/** Jueves 24 de diciembre de 2026, 11:00 en la clínica. */
const NOW = new Date('2026-12-24T15:00:00Z');

function block(
  id: string,
  startsAt: string,
  endsAt: string,
  reason: string | null = null,
) {
  return {
    id,
    doctorId: DOCTOR_ID,
    startsAt: new Date(startsAt),
    endsAt: new Date(endsAt),
    reason,
  };
}

describe('propuestas del doctor sobre sus horarios reservados', () => {
  const originalEnv = process.env;
  const appointmentsService = {
    getAgenda: jest.fn(),
    listTimeBlocks: jest.fn(),
    createTimeBlock: jest.fn(),
    deleteTimeBlock: jest.fn(),
  };
  const appointments = appointmentsService as unknown as AppointmentsService;
  let repo: InMemoryChatActionRepository;
  let actions: ChatActionsService;

  const tool = () => new ProposeTimeBlockTool(appointments, actions);

  function cardOf(output: unknown): ActionProposalAttachment {
    expect(output).toBeInstanceOf(ToolOutputWithLinks);
    return (output as ToolOutputWithLinks)
      .attachments[0] as ActionProposalAttachment;
  }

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
    actions = new ChatActionsService(repo, handlers, new ChatAuditLogger());
    appointmentsService.getAgenda.mockResolvedValue([]);
    appointmentsService.listTimeBlocks.mockResolvedValue([]);
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('es una herramienta de propuesta en la matriz de permisos', () => {
    expect(DOCTOR_TIME_BLOCK_TOOLS).toHaveLength(1);
    expect(isProposalTool(tool().name)).toBe(true);
  });

  it.each<[string, ChatActor]>([
    ['un visitante', { kind: 'anonymous' }],
    [
      'un paciente',
      { kind: 'user', userId: 'u-1', role: UserRole.PATIENT, patientId: 'p-1' },
    ],
    [
      'el administrador',
      { kind: 'user', userId: 'a-1', role: UserRole.ADMIN, patientId: null },
    ],
  ])('%s no propone ni consulta nada', async (_who, actor) => {
    await expect(
      tool().execute(
        actor,
        { action: 'block', date: '2026-12-29' },
        WEB_SESSION,
      ),
    ).resolves.toEqual({ error: 'not_a_doctor' });
    expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    expect(repo.actions).toEqual([]);
  });

  describe('reservar un horario', () => {
    it('propone el rango exacto con su motivo, sin crear la reserva', async () => {
      const output = await tool().execute(
        doctorActor,
        {
          action: 'block',
          date: '2026-12-29',
          from: '14:00',
          to: '16:00',
          reason: '  Curso  ',
        },
        WEB_SESSION,
      );

      expect(cardOf(output)).toMatchObject({
        kind: 'time_block_create',
        title: 'Horario reservado',
        lines: [
          { label: 'Desde', value: 'martes, 29 de diciembre, 14:00' },
          { label: 'Hasta', value: 'martes, 29 de diciembre, 16:00' },
          { label: 'Motivo', value: 'Curso' },
        ],
        note: 'En ese horario no se podrán agendar citas.',
        confirmLabel: 'Reservar horario',
      });
      expect(repo.actions[0]).toMatchObject({
        userId: DOCTOR_ID,
        kind: 'time_block_create',
        patientId: null,
        payload: {
          startsAt: '2026-12-29T18:00:00.000Z',
          endsAt: '2026-12-29T20:00:00.000Z',
          reason: 'Curso',
        },
        summary: {
          doneMessage:
            'Horario reservado: mar, 29 dic, 14:00 – mar, 29 dic, 16:00',
        },
      });
      expect(appointmentsService.createTimeBlock).not.toHaveBeenCalled();
    });

    it('sin horas reserva el día entero, y la tarjeta muestra hasta las 23:59 de ese día', async () => {
      const output = await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-29' },
        WEB_SESSION,
      );

      expect(cardOf(output).lines).toEqual([
        { label: 'Desde', value: 'martes, 29 de diciembre, 00:00' },
        { label: 'Hasta', value: 'martes, 29 de diciembre, 23:59' },
      ]);
      expect(repo.actions[0].payload).toEqual({
        startsAt: '2026-12-29T04:00:00.000Z',
        endsAt: '2026-12-30T04:00:00.000Z',
      });
    });

    it('con endDate reserva varios días seguidos (vacaciones)', async () => {
      await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-28', endDate: '2027-01-03' },
        WEB_SESSION,
      );

      expect(repo.actions[0].payload).toEqual({
        startsAt: '2026-12-28T04:00:00.000Z',
        endsAt: '2027-01-04T04:00:00.000Z',
      });
    });

    it('con solo la hora de inicio reserva hasta el final del día', async () => {
      await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-29', from: '15:00' },
        WEB_SESSION,
      );

      expect(repo.actions[0].payload).toEqual({
        startsAt: '2026-12-29T19:00:00.000Z',
        endsAt: '2026-12-30T04:00:00.000Z',
      });
    });

    it('un horario de hoy que todavía no terminó se puede reservar', async () => {
      await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-24', from: '10:00', to: '13:00' },
        WEB_SESSION,
      );

      expect(repo.actions).toHaveLength(1);
    });

    it.each([
      [
        'el fin antes del inicio',
        { from: '16:00', to: '14:00' },
        'invalid_range',
      ],
      ['inicio y fin iguales', { from: '14:00', to: '14:00' }, 'invalid_range'],
      [
        'una hora que no es múltiplo de 5',
        { from: '14:02', to: '16:00' },
        'invalid_time',
      ],
      ['más de 31 días', { endDate: '2027-02-15' }, 'too_long'],
    ])('con %s avisa y no propone', async (_case, extra, error) => {
      await expect(
        tool().execute(
          doctorActor,
          { action: 'block', date: '2026-12-29', ...extra },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error });
      expect(repo.actions).toEqual([]);
    });

    it('un día que no existe o un horario que ya terminó no se propone', async () => {
      await expect(
        tool().execute(
          doctorActor,
          { action: 'block', date: '2026-02-30' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'invalid_time' });
      await expect(
        tool().execute(
          doctorActor,
          { action: 'block', date: '2026-12-24', from: '08:00', to: '10:00' },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'past_time' });
      expect(repo.actions).toEqual([]);
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('si ya tiene citas en ese horario las muestra y no propone', async () => {
      appointmentsService.getAgenda.mockResolvedValue([
        // Terminó antes de que empiece la reserva: no choca.
        agendaAppointment({
          id: 'appt-antes',
          at: new Date('2026-12-29T17:00:00Z'),
          durationMinutes: 30,
        }),
        // Empezó antes pero sigue en curso a las 14:00: choca.
        agendaAppointment({
          id: 'appt-larga',
          at: new Date('2026-12-29T17:30:00Z'),
          durationMinutes: 60,
          firstName: 'Luis',
          lastName: 'Paz',
        }),
        agendaAppointment({
          id: 'appt-dentro',
          at: new Date('2026-12-29T19:00:00Z'),
        }),
      ]);

      const output = await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-29', from: '14:00', to: '16:00' },
        WEB_SESSION,
      );

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith({
        doctorId: DOCTOR_ID,
        status: 'confirmed',
        from: new Date('2026-12-29T10:00:00.000Z'),
        to: new Date('2026-12-29T20:00:00.000Z'),
      });
      expect(output).toMatchObject({
        error: 'has_appointments',
        appointments: [
          { time: '13:30', patient: 'Luis Paz', durationMinutes: 60 },
          { time: '15:00', patient: 'Ana Rojas' },
        ],
      });
      expect(JSON.stringify(output)).not.toContain('appt-');
      expect(repo.actions).toEqual([]);
    });

    it('la tarjeta va en el idioma del doctor', async () => {
      const output = await tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-29', from: '14:00', to: '16:00' },
        toolContext({ locale: 'pt' }),
      );

      expect(cardOf(output)).toMatchObject({
        title: 'Horário reservado',
        confirmLabel: 'Reservar horário',
        lines: [{ label: 'De' }, { label: 'Até' }],
      });
    });
  });

  describe('liberar un horario', () => {
    const course = block(
      'block-curso',
      '2026-12-29T18:00:00Z',
      '2026-12-29T20:00:00Z',
      'Curso',
    );
    const lunch = block(
      'block-almuerzo',
      '2026-12-29T16:00:00Z',
      '2026-12-29T17:00:00Z',
    );

    it('si ese día tiene una sola reserva, propone quitar esa', async () => {
      appointmentsService.listTimeBlocks.mockResolvedValue([course]);

      const output = await tool().execute(
        doctorActor,
        { action: 'unblock', date: '2026-12-29' },
        WEB_SESSION,
      );

      expect(appointmentsService.listTimeBlocks).toHaveBeenCalledWith(
        DOCTOR_ID,
        new Date('2026-12-29T04:00:00.000Z'),
        new Date('2026-12-30T04:00:00.000Z'),
      );
      expect(cardOf(output)).toMatchObject({
        kind: 'time_block_delete',
        title: 'Quitar una reserva',
        lines: [
          { label: 'Desde', value: 'martes, 29 de diciembre, 14:00' },
          { label: 'Hasta', value: 'martes, 29 de diciembre, 16:00' },
          { label: 'Motivo', value: 'Curso' },
        ],
        note: 'El horario vuelve a quedar disponible.',
        confirmLabel: 'Quitar reserva',
      });
      expect(repo.actions[0].payload).toEqual({ blockId: 'block-curso' });
      expect(appointmentsService.deleteTimeBlock).not.toHaveBeenCalled();
      // El id de la reserva no llega al modelo.
      expect(
        JSON.stringify((output as ToolOutputWithLinks).data),
      ).not.toContain('block-curso');
    });

    it('con varias reservas ese día las muestra y pregunta cuál', async () => {
      appointmentsService.listTimeBlocks.mockResolvedValue([lunch, course]);

      const output = await tool().execute(
        doctorActor,
        { action: 'unblock', date: '2026-12-29' },
        WEB_SESSION,
      );

      expect(output).toEqual({
        ambiguous: true,
        reservedTimes: [
          { from: '2026-12-29 12:00', to: '2026-12-29 13:00' },
          { from: '2026-12-29 14:00', to: '2026-12-29 16:00', reason: 'Curso' },
        ],
        note: expect.stringContaining('pregunta cuál') as unknown,
      });
      expect(repo.actions).toEqual([]);
    });

    it('con la hora elige la reserva que la cubre', async () => {
      appointmentsService.listTimeBlocks.mockResolvedValue([lunch, course]);

      await tool().execute(
        doctorActor,
        { action: 'unblock', date: '2026-12-29', from: '15:30' },
        WEB_SESSION,
      );

      expect(repo.actions[0].payload).toEqual({ blockId: 'block-curso' });
    });

    it.each([
      ['ese día no tiene reservas', [], {}],
      ['ninguna cubre esa hora', [course], { from: '16:00' }],
    ])('si %s lo dice', async (_case, blocks, extra) => {
      appointmentsService.listTimeBlocks.mockResolvedValue(blocks);

      await expect(
        tool().execute(
          doctorActor,
          { action: 'unblock', date: '2026-12-29', ...extra },
          WEB_SESSION,
        ),
      ).resolves.toMatchObject({ error: 'block_not_found' });
      expect(repo.actions).toEqual([]);
    });
  });

  it('por WhatsApp no queda ninguna propuesta', async () => {
    await expect(
      tool().execute(
        doctorActor,
        { action: 'block', date: '2026-12-29' },
        WHATSAPP_LINKED,
      ),
    ).resolves.toBe(PROPOSAL_UNAVAILABLE);
    expect(repo.actions).toEqual([]);
  });

  describe('validación de argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('no acepta un id de reserva ni de doctor', async () => {
      const dto = tool().argsDto;

      await expect(
        validator.validate(dto, {
          action: 'unblock',
          date: '2026-12-29',
          blockId: 'block-1',
        }),
      ).resolves.toEqual({ ok: false, fields: ['blockId'] });
      await expect(
        validator.validate(dto, {
          action: 'block',
          date: '2026-12-29',
          doctorId: 'doctor-2',
        }),
      ).resolves.toEqual({ ok: false, fields: ['doctorId'] });
    });

    it('valida la acción, las fechas y las horas', async () => {
      await expect(
        validator.validate(tool().argsDto, {
          action: 'delete',
          date: '29/12',
          from: '2pm',
        }),
      ).resolves.toEqual({ ok: false, fields: ['action', 'date', 'from'] });
    });
  });
});
