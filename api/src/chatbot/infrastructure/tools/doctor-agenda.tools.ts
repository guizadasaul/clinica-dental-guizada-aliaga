import { Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient.js';
import type { DoctorTimeBlock } from '../../../appointments/domain/DoctorTimeBlock.js';
import { reportedAppointmentStatus } from '../../../reports/domain/OperationalReport.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  addDays,
  clinicDate,
  clinicDayStart,
  clinicTime,
  clinicWeekday,
  daysBetween,
  weekdayOf,
} from './clinic-time.js';
import {
  DATE_PARAMETER,
  doctorIdOf,
  NO_ARGS,
  NO_PARAMETERS,
  NOT_A_DOCTOR,
} from './doctor-common.js';
import {
  AGENDA_STATUSES,
  DOCTOR_SCOPES,
  FreeSlotsArgsDto,
  MyAgendaArgsDto,
} from './dto/doctor-tool-args.dto.js';
import type { AgendaStatus } from './dto/doctor-tool-args.dto.js';

/**
 * Agenda del odontólogo. El doctor es siempre `actor.userId`; ningún
 * argumento acepta un doctorId. La agenda común (scope "all") es la misma
 * que ve en el panel y pide sesión o número vinculado.
 */
const MAX_AGENDA_DAYS = 31;
/** Sin fechas: hoy y los 6 días siguientes («¿qué tengo esta semana?»). */
const DEFAULT_AGENDA_DAYS = 7;
/** Las faltas siempre son pasadas: sin fechas se miran los últimos 30 días. */
const DEFAULT_NO_SHOW_DAYS = 30;
const MAX_AGENDA_ITEMS = 50;
const DEFAULT_SLOT_DAYS = 3;
const MAX_SLOTS_PER_DAY = 24;

/** Estados que ve el doctor; held/expired son reservas sin pagar, no citas. */
export const STATUS_LABEL: Record<string, string> = {
  confirmed: 'confirmada',
  attended: 'atendida',
  cancelled: 'cancelada',
  no_show: 'no asistió',
};

/** Nombre del paciente, o del invitado si todavía no tiene ficha. */
export function patientName(appointment: AppointmentWithPatient): string {
  const first = appointment.patientFirstName ?? appointment.guestFirstName;
  const last =
    appointment.patientLastNamePaternal ?? appointment.guestLastNamePaternal;
  return [first, last].filter(Boolean).join(' ') || 'Paciente sin nombre';
}

export function agendaView(appointment: AppointmentWithPatient, now: Date) {
  // Una confirmada cuya hora ya pasó cuenta como atendida, igual que en los
  // reportes (reportedAppointmentStatus).
  const status =
    reportedAppointmentStatus(
      appointment.status,
      appointment.appointmentDatetime,
      now,
    ) ?? appointment.status;
  return {
    date: clinicDate(appointment.appointmentDatetime),
    weekday: clinicWeekday(appointment.appointmentDatetime),
    time: clinicTime(appointment.appointmentDatetime),
    patient: patientName(appointment),
    phone: appointment.patientPhone ?? appointment.guestPhone,
    status: STATUS_LABEL[status] ?? status,
    ...(appointment.treatmentName && { treatment: appointment.treatmentName }),
    durationMinutes: appointment.durationMinutes,
  };
}

function blockView(block: DoctorTimeBlock) {
  return {
    from: `${clinicDate(block.startsAt)} ${clinicTime(block.startsAt)}`,
    to: `${clinicDate(block.endsAt)} ${clinicTime(block.endsAt)}`,
    weekday: clinicWeekday(block.startsAt),
    ...(block.reason && { reason: block.reason }),
  };
}

function agendaRange(
  args: MyAgendaArgsDto,
  status: AgendaStatus,
): { from: string; to: string } {
  const today = clinicDate(new Date());
  if (!args.from && !args.to && status === 'no_show') {
    return { from: addDays(today, -(DEFAULT_NO_SHOW_DAYS - 1)), to: today };
  }
  const from = args.from ?? today;
  const to =
    args.to ?? (args.from ? from : addDays(from, DEFAULT_AGENDA_DAYS - 1));
  return { from, to };
}

@Injectable()
export class GetMyAgendaTool implements ChatTool<MyAgendaArgsDto> {
  readonly name = 'get_my_agenda';
  readonly description =
    'Citas entre dos fechas, con paciente, tratamiento y estado, y los horarios que reservó. Sin fechas: hoy y 6 días más (no_show: los últimos 30 días); un solo día: from = to. Máx. 31 días. scope "all": la agenda de todos los doctores.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      from: DATE_PARAMETER,
      to: { type: 'string', description: 'YYYY-MM-DD inclusive' },
      status: {
        type: 'string',
        enum: [...AGENDA_STATUSES],
        description: 'por defecto confirmed',
      },
      scope: {
        type: 'string',
        enum: [...DOCTOR_SCOPES],
        description: 'por defecto mine',
      },
    },
    additionalProperties: false,
  };
  readonly argsDto = MyAgendaArgsDto;

  constructor(private readonly appointmentsService: AppointmentsService) {}

  async execute(
    actor: ChatActor,
    args: MyAgendaArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const status: AgendaStatus = args.status ?? 'confirmed';
    const { from, to } = agendaRange(args, status);
    const days = daysBetween(from, to);
    if (days < 0 || days >= MAX_AGENDA_DAYS) {
      return {
        error: 'invalid_range',
        note: 'Rango de 1 a 31 días, con from <= to.',
      };
    }
    // La agenda de los demás doctores pide la misma certeza que el panel.
    const everyone =
      args.scope === 'all' && assuranceAtLeast(context.assurance, 'linked');
    const start = clinicDayStart(from);
    const end = clinicDayStart(addDays(to, 1));
    const now = new Date();
    const [appointments, blocks] = await Promise.all([
      this.appointmentsService.getAgenda({
        ...(!everyone && { doctorId }),
        ...(status !== 'all' && { status }),
        from: start,
        to: end,
      }),
      this.appointmentsService.listTimeBlocks(doctorId, start, end),
    ]);
    const shown = appointments.filter((a) => a.status in STATUS_LABEL);
    return {
      from,
      to,
      status,
      scope: everyone ? 'all' : 'mine',
      total: shown.length,
      appointments: shown.slice(0, MAX_AGENDA_ITEMS).map((a) => ({
        ...agendaView(a, now),
        ...(everyone && { doctor: a.doctorName }),
      })),
      ...(blocks.length > 0 && { reservedTimes: blocks.map(blockView) }),
    };
  }
}

@Injectable()
export class GetMyNextPatientTool implements ChatTool<object> {
  readonly name = 'get_my_next_patient';
  readonly description =
    'Próximo paciente de este odontólogo: la siguiente cita confirmada desde ahora.';
  readonly parameters = NO_PARAMETERS;
  readonly argsDto = NO_ARGS;

  constructor(private readonly appointmentsService: AppointmentsService) {}

  async execute(actor: ChatActor): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const now = new Date();
    const [next] = await this.appointmentsService.getAgenda({
      doctorId,
      status: 'confirmed',
      from: now,
    });
    return next
      ? agendaView(next, now)
      : { none: true, note: 'No tiene citas confirmadas próximas.' };
  }
}

@Injectable()
export class GetMyFreeSlotsTool implements ChatTool<FreeSlotsArgsDto> {
  readonly name = 'get_my_free_slots';
  readonly description =
    'Horarios libres de su agenda dentro de su horario de atención, por día. Sin fechas: hoy y 2 días más. Máx. 14 días.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      from: DATE_PARAMETER,
      days: { type: 'integer', minimum: 1, maximum: 14 },
    },
    additionalProperties: false,
  };
  readonly argsDto = FreeSlotsArgsDto;

  constructor(private readonly appointmentsService: AppointmentsService) {}

  async execute(actor: ChatActor, args: FreeSlotsArgsDto): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const from = args.from ?? clinicDate(new Date());
    const days = args.days ?? DEFAULT_SLOT_DAYS;
    const availability = await this.appointmentsService.getAvailabilityRange(
      doctorId,
      from,
      days,
    );
    return {
      from,
      days,
      byDay: Object.entries(availability.slotsByDate).map(([date, slots]) => ({
        date,
        weekday: weekdayOf(date),
        free: slots.length,
        slots: slots
          .slice(0, MAX_SLOTS_PER_DAY)
          .map((slot) => clinicTime(new Date(slot))),
      })),
      note: 'Son los horarios de 30 minutos libres dentro de su horario de atención. Puede agendar también fuera de ese horario.',
    };
  }
}

export const DOCTOR_AGENDA_TOOLS = [
  GetMyAgendaTool,
  GetMyNextPatientTool,
  GetMyFreeSlotsTool,
];
