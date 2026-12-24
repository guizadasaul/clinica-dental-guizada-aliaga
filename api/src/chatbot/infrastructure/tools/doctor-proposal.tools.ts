import { Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import { AppointmentSource } from '../../../appointments/domain/Appointment.js';
import type { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient.js';
import { SLOT_MINUTES } from '../../../appointments/domain/ClinicSchedule.js';
import { PatientsService } from '../../../patients/application/patients.service.js';
import { TreatmentsService } from '../../../treatments/application/treatments.service.js';
import {
  FIELD,
  minutesLabel,
  NOTE,
  tr,
} from '../../application/action-texts.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActionKind } from '../../domain/ChatAction.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { ActionProposalLine } from '../../domain/ChatAttachment.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import {
  addDays,
  clinicDate,
  clinicDayStart,
  clinicTime,
  normalizeText,
} from './clinic-time.js';
import { agendaView, patientName } from './doctor-agenda.tools.js';
import {
  DATE_PARAMETER,
  doctorIdOf,
  NOT_A_DOCTOR,
  PATIENT_PARAMETER,
  TIME_PARAMETER,
} from './doctor-common.js';
import { DOCTOR_CHARGE_TOOLS } from './doctor-charge.tools.js';
import { DOCTOR_QUOTE_TOOLS } from './doctor-quote.tools.js';
import { DOCTOR_TIME_BLOCK_TOOLS } from './doctor-time-block.tools.js';
import { DOCTOR_TREATMENT_TOOLS } from './doctor-treatment.tools.js';
import {
  APPOINTMENT_CHANGES,
  ProposeAppointmentArgsDto,
  ProposeAppointmentChangeArgsDto,
} from './dto/doctor-proposal-args.dto.js';
import type { AppointmentChange } from './dto/doctor-proposal-args.dto.js';
import { loadPatients, scopeFor, searchPatients } from './patient-lookup.js';
import {
  findPatient,
  findTreatment,
  floorToStep,
  found,
  insideWorkingHours,
  instantOf,
  instead,
  isOnStep,
  line,
  problem,
  STEP_MINUTES,
  summaryOf,
  whenLong,
  whenShort,
} from './proposal-helpers.js';
import type { Resolved } from './proposal-helpers.js';

/**
 * Propuestas sobre las citas del odontólogo (solo en su panel, con sesión).
 * Ninguna guarda nada: validan lo que pueden, arman la tarjeta con los datos
 * exactos y dejan la propuesta pendiente. La cita se crea o cambia recién
 * cuando el doctor toca el botón, con el mismo servicio que usa la agenda.
 */
const UPCOMING_DAYS = 180;
const PAST_DAYS = 60;
const MAX_CANDIDATES = 8;
const DURATION_PARAMETER = {
  type: 'integer',
  minimum: 5,
  maximum: 480,
  description: 'minutos, múltiplo de 5',
};

const SLOT_PROBLEM = {
  appointment: problem(
    'slot_taken',
    'Ya tiene una cita que choca con ese horario. Dilo y ofrece otro (get_my_free_slots).',
  ),
  block: problem(
    'slot_reserved',
    'Ese horario lo tiene reservado en su agenda. Dilo y ofrece otro, o quitar la reserva.',
  ),
};

function invalidTime(): unknown {
  return problem(
    'invalid_time',
    `Esa fecha u hora no existe o no es múltiplo de ${STEP_MINUTES} minutos.`,
  );
}

@Injectable()
export class ProposeAppointmentTool implements ChatTool<ProposeAppointmentArgsDto> {
  readonly name = 'propose_appointment';
  readonly description =
    'Prepara una cita nueva en SU agenda para un paciente con ficha. NO la guarda: muestra una tarjeta y el doctor la confirma. Llámala apenas tengas paciente, día y hora. walkIn: paciente que llegó sin cita y se atiende ahora.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      patient: PATIENT_PARAMETER,
      date: DATE_PARAMETER,
      time: TIME_PARAMETER,
      durationMinutes: DURATION_PARAMETER,
      treatment: {
        type: 'string',
        maxLength: 80,
        description: 'nombre del tratamiento, si lo dijo',
      },
      notes: { type: 'string', maxLength: 300 },
      walkIn: { type: 'boolean' },
    },
    required: ['patient', 'date', 'time'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeAppointmentArgsDto;

  constructor(
    private readonly patientsService: PatientsService,
    private readonly appointmentsService: AppointmentsService,
    private readonly treatmentsService: TreatmentsService,
    private readonly actions: ChatActionsService,
  ) {}

  async execute(
    actor: ChatActor,
    args: ProposeAppointmentArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const start = this.startOf(args, new Date());
    if (!start.ok) return start.output;
    const patient = await findPatient(
      this.patientsService,
      doctorId,
      args.patient,
      context,
    );
    if (!patient.ok) return patient.output;
    const treatment = await findTreatment(
      this.treatmentsService,
      args.treatment,
    );
    if (!treatment.ok) return treatment.output;

    const durationMinutes =
      args.durationMinutes ?? treatment.value?.estimatedMinutes ?? SLOT_MINUTES;
    const conflict = await this.appointmentsService.slotConflict(
      doctorId,
      start.value,
      durationMinutes,
    );
    if (conflict) return SLOT_PROBLEM[conflict];

    const { locale } = context;
    const notes = args.notes?.trim();
    const lines: ActionProposalLine[] = [
      line(FIELD.patient, patient.value.name, locale),
      line(FIELD.when, whenLong(start.value, locale), locale),
      line(FIELD.duration, minutesLabel(durationMinutes), locale),
      ...(treatment.value
        ? [line(FIELD.treatment, treatment.value.name, locale)]
        : []),
      ...(notes ? [line(FIELD.notes, notes, locale)] : []),
    ];
    const cardNotes = [
      tr(args.walkIn ? NOTE.walkIn : NOTE.notifiesPatient, locale),
      ...((await this.isOutsideHours(doctorId, start.value, durationMinutes))
        ? [tr(NOTE.outsideHours, locale)]
        : []),
    ];
    return this.actions.propose(actor, context, {
      kind: 'appointment_create',
      patientId: patient.value.patientId,
      payload: {
        patientId: patient.value.patientId,
        appointmentDatetime: start.value.toISOString(),
        durationMinutes,
        ...(treatment.value && { treatmentId: treatment.value.id }),
        ...(notes && { notes }),
        ...(args.walkIn && { walkIn: true }),
      },
      summary: summaryOf(
        'appointment_create',
        locale,
        lines,
        cardNotes,
        `${whenShort(start.value, locale)} · ${patient.value.name}`,
      ),
    });
  }

  /** Mismas reglas de hora que createByDoctor, para avisar antes de mostrar la tarjeta. */
  private startOf(args: ProposeAppointmentArgsDto, now: Date): Resolved<Date> {
    const requested = instantOf(args.date, args.time);
    if (!requested) return instead(invalidTime());
    if (args.walkIn) {
      // Llegó recién: «ahora» casi nunca cae en un múltiplo de 5, se baja al anterior.
      const start = floorToStep(requested);
      return clinicDate(start) === clinicDate(now)
        ? found(start)
        : instead(
            problem(
              'walk_in_not_today',
              'Un paciente sin cita se registra en un horario de hoy.',
            ),
          );
    }
    if (!isOnStep(requested)) return instead(invalidTime());
    return requested.getTime() > now.getTime()
      ? found(requested)
      : instead(
          problem(
            'past_time',
            'Ese horario ya pasó: una cita tiene que ser en el futuro. Revisa la fecha con la lista de días del contexto.',
          ),
        );
  }

  private async isOutsideHours(
    doctorId: string,
    start: Date,
    durationMinutes: number,
  ): Promise<boolean> {
    const schedule = await this.appointmentsService.getDoctorSchedule(doctorId);
    return !insideWorkingHours(
      schedule,
      clinicDate(start),
      clinicTime(start),
      durationMinutes,
    );
  }
}

interface ChangePlan {
  kind: ChatActionKind;
  /** Estado en que tiene que estar la cita que se busca. */
  status: 'confirmed' | 'no_show';
  /** Citas que ya pasaron (asistencia) o las de hoy en adelante. */
  past: boolean;
  missing: string;
}

const CHANGE_PLAN: Record<AppointmentChange, ChangePlan> = {
  reschedule: {
    kind: 'appointment_reschedule',
    status: 'confirmed',
    past: false,
    missing:
      'No tiene una cita confirmada de ese paciente desde hoy. Revisa el nombre o el día (get_my_agenda).',
  },
  cancel: {
    kind: 'appointment_cancel',
    status: 'confirmed',
    past: false,
    missing:
      'No tiene una cita confirmada de ese paciente desde hoy. Revisa el nombre o el día (get_my_agenda).',
  },
  no_show: {
    kind: 'appointment_no_show',
    status: 'confirmed',
    past: true,
    missing:
      'No tiene una cita ya pasada de ese paciente en los últimos 60 días. Solo se marca «No asistió» en una cita que ya pasó.',
  },
  undo_no_show: {
    kind: 'appointment_undo_no_show',
    status: 'no_show',
    past: true,
    missing:
      'Ese paciente no tiene una cita marcada como «No asistió» en los últimos 60 días.',
  },
};

@Injectable()
export class ProposeAppointmentChangeTool implements ChatTool<ProposeAppointmentChangeArgsDto> {
  readonly name = 'propose_appointment_change';
  readonly description =
    'Prepara un cambio en una cita de SU agenda: reschedule (pide newDate o newTime), cancel, no_show (no asistió, cita ya pasada) o undo_no_show. NO lo guarda: muestra una tarjeta y el doctor la confirma. date y time son los de la cita actual, solo si el paciente tiene más de una.';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      action: { type: 'string', enum: [...APPOINTMENT_CHANGES] },
      patient: PATIENT_PARAMETER,
      date: DATE_PARAMETER,
      time: TIME_PARAMETER,
      newDate: DATE_PARAMETER,
      newTime: TIME_PARAMETER,
      durationMinutes: DURATION_PARAMETER,
      reason: { type: 'string', maxLength: 200 },
    },
    required: ['action', 'patient'],
    additionalProperties: false,
  };
  readonly argsDto = ProposeAppointmentChangeArgsDto;

  constructor(
    private readonly patientsService: PatientsService,
    private readonly appointmentsService: AppointmentsService,
    private readonly actions: ChatActionsService,
  ) {}

  async execute(
    actor: ChatActor,
    args: ProposeAppointmentChangeArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    const doctorId = doctorIdOf(actor);
    if (!doctorId) return NOT_A_DOCTOR;
    const now = new Date();
    const appointment = await this.findAppointment(
      doctorId,
      args,
      context,
      now,
    );
    if (!appointment.ok) return appointment.output;
    if (args.action === 'reschedule') {
      return this.proposeReschedule(actor, context, appointment.value, args);
    }
    return this.proposeSimple(actor, context, appointment.value, args);
  }

  /**
   * La cita a la que se refiere el doctor, dentro de SU agenda: por la ficha
   * del paciente o, si reservó por la web sin ficha, por el nombre que dejó.
   */
  private async findAppointment(
    doctorId: string,
    args: ProposeAppointmentChangeArgsDto,
    context: ToolContext,
    now: Date,
  ): Promise<Resolved<AppointmentWithPatient>> {
    const plan = CHANGE_PLAN[args.action];
    const today = clinicDate(now);
    const [patients, agenda] = await Promise.all([
      loadPatients(this.patientsService, doctorId, scopeFor(context)),
      this.appointmentsService.getAgenda({
        doctorId,
        status: plan.status,
        from: plan.past
          ? clinicDayStart(addDays(today, -PAST_DAYS))
          : clinicDayStart(today),
        to: plan.past ? now : clinicDayStart(addDays(today, UPCOMING_DAYS)),
      }),
    ]);
    const ids = new Set(
      searchPatients(patients, args.patient).map((p) => p.patientId),
    );
    const words = normalizeText(args.patient).split(/\s+/).filter(Boolean);
    const matches = agenda.filter((a) => {
      if (args.date && clinicDate(a.appointmentDatetime) !== args.date) {
        return false;
      }
      if (args.time && clinicTime(a.appointmentDatetime) !== args.time) {
        return false;
      }
      if (a.patientId) return ids.has(a.patientId);
      const guest = normalizeText(patientName(a));
      return words.every((word) => guest.includes(word));
    });
    if (matches.length === 0) {
      return instead(problem('appointment_not_found', plan.missing));
    }
    // La asistencia se marca sobre la más reciente: «Ana no vino» es su última
    // cita. Solo si todas son de la misma persona: entre dos pacientes no se elige.
    const people = new Set(
      matches.map((a) => a.patientId ?? normalizeText(patientName(a))),
    );
    if (people.size === 1 && plan.past && !args.date) {
      return found(matches.at(-1)!);
    }
    if (matches.length === 1) return found(matches[0]);
    return instead({
      ambiguous: true,
      appointments: matches
        .slice(0, MAX_CANDIDATES)
        .map((a) => agendaView(a, now)),
      note: 'Hay más de una cita: muéstralas y pregunta cuál. Llama otra vez con date (y time si son el mismo día).',
    });
  }

  private async proposeReschedule(
    actor: ChatActor,
    context: ToolContext,
    appointment: AppointmentWithPatient,
    args: ProposeAppointmentChangeArgsDto,
  ): Promise<unknown> {
    if (!args.newDate && !args.newTime) {
      return problem(
        'new_time_required',
        'Falta a qué día u hora se mueve: pregúntalo.',
      );
    }
    const current = appointment.appointmentDatetime;
    const start = instantOf(
      args.newDate ?? clinicDate(current),
      args.newTime ?? clinicTime(current),
    );
    if (!start || !isOnStep(start)) return invalidTime();
    if (start.getTime() <= Date.now()) {
      return problem(
        'past_time',
        'El nuevo horario ya pasó: tiene que ser en el futuro.',
      );
    }
    const durationMinutes = args.durationMinutes ?? appointment.durationMinutes;
    const conflict = await this.appointmentsService.slotConflict(
      appointment.doctorId,
      start,
      durationMinutes,
      appointment.id,
    );
    if (conflict) return SLOT_PROBLEM[conflict];

    const { locale } = context;
    const name = patientName(appointment);
    const lines: ActionProposalLine[] = [
      line(FIELD.patient, name, locale),
      line(FIELD.currentWhen, whenLong(current, locale), locale),
      line(FIELD.newWhen, whenLong(start, locale), locale),
      ...(durationMinutes === appointment.durationMinutes
        ? []
        : [line(FIELD.duration, minutesLabel(durationMinutes), locale)]),
    ];
    return this.actions.propose(actor, context, {
      kind: 'appointment_reschedule',
      patientId: appointment.patientId,
      payload: {
        appointmentId: appointment.id,
        expectedDatetime: current.toISOString(),
        appointmentDatetime: start.toISOString(),
        durationMinutes,
      },
      summary: summaryOf(
        'appointment_reschedule',
        locale,
        lines,
        [tr(NOTE.notifiesPatient, locale)],
        `${whenShort(start, locale)} · ${name}`,
      ),
    });
  }

  /** Cancelar y la asistencia: una cita, sin horario nuevo. */
  private proposeSimple(
    actor: ChatActor,
    context: ToolContext,
    appointment: AppointmentWithPatient,
    args: ProposeAppointmentChangeArgsDto,
  ): Promise<unknown> {
    const { kind } = CHANGE_PLAN[args.action];
    const { locale } = context;
    const name = patientName(appointment);
    const when = appointment.appointmentDatetime;
    const reason = args.action === 'cancel' ? args.reason?.trim() : undefined;
    const lines: ActionProposalLine[] = [
      line(FIELD.patient, name, locale),
      line(FIELD.when, whenLong(when, locale), locale),
      ...(appointment.treatmentName
        ? [line(FIELD.treatment, appointment.treatmentName, locale)]
        : []),
      ...(reason ? [line(FIELD.reason, reason, locale)] : []),
    ];
    return this.actions.propose(actor, context, {
      kind,
      patientId: appointment.patientId,
      payload: {
        appointmentId: appointment.id,
        expectedDatetime: when.toISOString(),
        ...(reason && { reason }),
      },
      summary: summaryOf(
        kind,
        locale,
        lines,
        [tr(this.consequence(args.action, appointment), locale)],
        `${whenShort(when, locale)} · ${name}`,
      ),
    });
  }

  private consequence(
    action: AppointmentChange,
    appointment: AppointmentWithPatient,
  ): (typeof NOTE)[keyof typeof NOTE] {
    if (action === 'no_show') return NOTE.noShow;
    if (action === 'undo_no_show') return NOTE.undoNoShow;
    // Una reserva de la web confirmada ya se pagó: la clínica no devuelve.
    return appointment.source === AppointmentSource.PUBLIC_WEB
      ? NOTE.cancelPaidWeb
      : NOTE.cancelFreesSlot;
  }
}

export const DOCTOR_PROPOSAL_TOOLS = [
  ProposeAppointmentTool,
  ProposeAppointmentChangeTool,
  ...DOCTOR_TIME_BLOCK_TOOLS,
  ...DOCTOR_CHARGE_TOOLS,
  ...DOCTOR_TREATMENT_TOOLS,
  ...DOCTOR_QUOTE_TOOLS,
];
