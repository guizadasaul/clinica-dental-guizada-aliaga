import { ConflictException, Injectable } from '@nestjs/common';
import { AppointmentsService } from '../../../appointments/application/appointments.service.js';
import type { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient.js';
import type { ChatActionKind } from '../../domain/ChatAction.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type {
  ChatActionExecution,
  ChatActionHandler,
  ChatActionResult,
} from '../../domain/ChatActionHandler.js';
import { clinicDate } from '../tools/clinic-time.js';
import { panelLinks } from '../tools/panel-links.js';
import { PayloadReader } from './payload-reader.js';

/**
 * Lo que se ejecuta cuando el doctor confirma una propuesta sobre su agenda.
 * Cada manejador llama al mismo método de AppointmentsService que usa la
 * pantalla de la agenda: sus reglas (horario libre, cita propia, estado) se
 * aplican otra vez al guardar. El doctor es siempre quien confirma
 * (`execution.userId`), nunca un dato de la propuesta.
 */
const CHANGED_MESSAGE =
  'La cita cambió mientras tanto. Pídemelo otra vez para ver los datos de ahora';

/**
 * El botón de la tarjeta ya resuelta: la agenda en el día de la cita. Con
 * `open`, además con esa cita abierta.
 */
function agendaResult(
  execution: ChatActionExecution,
  appointment: AppointmentWithPatient,
  open = true,
): ChatActionResult {
  return {
    ref: appointment.id,
    links: [
      panelLinks.agenda(
        execution.locale,
        clinicDate(appointment.appointmentDatetime),
        open ? appointment.id : undefined,
      ),
    ],
  };
}

/**
 * La agenda en el día del que hablaba la propuesta, para hacerlo a mano si no
 * se pudo guardar. Sin ese día (ya no está o vino mal), la agenda de hoy.
 */
function agendaOn(
  locale: ChatLocale,
  payload: Record<string, unknown> | null,
  field: string,
): ChatLink {
  const value = payload?.[field];
  const instant = typeof value === 'string' ? new Date(value) : null;
  return panelLinks.agenda(
    locale,
    instant && !Number.isNaN(instant.getTime())
      ? clinicDate(instant)
      : undefined,
  );
}

/**
 * Cambios sobre una cita que ya existe: antes de tocarla se comprueba que
 * sigue en el horario que mostró la tarjeta. Si alguien la movió desde el
 * panel entre la propuesta y la confirmación, no se ejecuta.
 */
abstract class ExistingAppointmentHandler implements ChatActionHandler {
  abstract readonly kind: ChatActionKind;
  /** Si después del cambio la cita sigue en la agenda para abrirla desde el botón. */
  protected readonly staysInAgenda: boolean = true;

  protected constructor(protected readonly appointments: AppointmentsService) {}

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const appointmentId = reader.string('appointmentId');
    const expected = reader.instant('expectedDatetime');
    const current = await this.appointments.getOwnAppointment(
      execution.userId,
      appointmentId,
    );
    if (current.appointmentDatetime.toISOString() !== expected) {
      throw new ConflictException(CHANGED_MESSAGE);
    }
    return agendaResult(
      execution,
      await this.apply(execution.userId, appointmentId, reader),
      this.staysInAgenda,
    );
  }

  /** El día donde está hoy la cita: ahí se cambia a mano. */
  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink {
    return agendaOn(locale, payload, 'expectedDatetime');
  }

  protected abstract apply(
    doctorId: string,
    appointmentId: string,
    reader: PayloadReader,
  ): Promise<AppointmentWithPatient>;
}

@Injectable()
export class AppointmentCreateHandler implements ChatActionHandler {
  readonly kind = 'appointment_create';

  constructor(private readonly appointments: AppointmentsService) {}

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const created = await this.appointments.createByDoctor(execution.userId, {
      patientId: reader.string('patientId'),
      appointmentDatetime: reader.instant('appointmentDatetime'),
      durationMinutes: reader.integer('durationMinutes'),
      treatmentId: reader.optionalString('treatmentId'),
      notes: reader.optionalString('notes'),
      walkIn: reader.flag('walkIn'),
    });
    return agendaResult(execution, created);
  }

  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink {
    return agendaOn(locale, payload, 'appointmentDatetime');
  }
}

@Injectable()
export class AppointmentRescheduleHandler extends ExistingAppointmentHandler {
  readonly kind = 'appointment_reschedule';

  constructor(appointments: AppointmentsService) {
    super(appointments);
  }

  protected apply(
    doctorId: string,
    appointmentId: string,
    reader: PayloadReader,
  ): Promise<AppointmentWithPatient> {
    return this.appointments.rescheduleByDoctor(doctorId, appointmentId, {
      appointmentDatetime: reader.instant('appointmentDatetime'),
      durationMinutes: reader.integer('durationMinutes'),
    });
  }
}

@Injectable()
export class AppointmentCancelHandler extends ExistingAppointmentHandler {
  readonly kind = 'appointment_cancel';
  // Una cita cancelada ya no se lista en la agenda: el botón lleva a ese día.
  protected override readonly staysInAgenda = false;

  constructor(appointments: AppointmentsService) {
    super(appointments);
  }

  protected apply(
    doctorId: string,
    appointmentId: string,
    reader: PayloadReader,
  ): Promise<AppointmentWithPatient> {
    return this.appointments.cancelByDoctor(
      doctorId,
      appointmentId,
      reader.optionalString('reason'),
    );
  }
}

@Injectable()
export class AppointmentNoShowHandler extends ExistingAppointmentHandler {
  readonly kind = 'appointment_no_show';

  constructor(appointments: AppointmentsService) {
    super(appointments);
  }

  protected apply(
    doctorId: string,
    appointmentId: string,
  ): Promise<AppointmentWithPatient> {
    return this.appointments.markNoShow(doctorId, appointmentId);
  }
}

@Injectable()
export class AppointmentUndoNoShowHandler extends ExistingAppointmentHandler {
  readonly kind = 'appointment_undo_no_show';

  constructor(appointments: AppointmentsService) {
    super(appointments);
  }

  protected apply(
    doctorId: string,
    appointmentId: string,
  ): Promise<AppointmentWithPatient> {
    return this.appointments.undoNoShow(doctorId, appointmentId);
  }
}

@Injectable()
export class TimeBlockCreateHandler implements ChatActionHandler {
  readonly kind = 'time_block_create';

  constructor(private readonly appointments: AppointmentsService) {}

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const reader = new PayloadReader(this.kind, payload);
    const block = await this.appointments.createTimeBlock(execution.userId, {
      startsAt: reader.instant('startsAt'),
      endsAt: reader.instant('endsAt'),
      reason: reader.optionalString('reason'),
    });
    return {
      ref: block.id,
      links: [panelLinks.agenda(execution.locale, clinicDate(block.startsAt))],
    };
  }

  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink {
    return agendaOn(locale, payload, 'startsAt');
  }
}

@Injectable()
export class TimeBlockDeleteHandler implements ChatActionHandler {
  readonly kind = 'time_block_delete';

  constructor(private readonly appointments: AppointmentsService) {}

  async execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult> {
    const blockId = new PayloadReader(this.kind, payload).string('blockId');
    await this.appointments.deleteTimeBlock(execution.userId, blockId);
    return { ref: blockId, links: [panelLinks.agenda(execution.locale)] };
  }

  manualLink(locale: ChatLocale): ChatLink {
    return panelLinks.agenda(locale);
  }
}

export const APPOINTMENT_ACTION_HANDLERS = [
  AppointmentCreateHandler,
  AppointmentRescheduleHandler,
  AppointmentCancelHandler,
  AppointmentNoShowHandler,
  AppointmentUndoNoShowHandler,
  TimeBlockCreateHandler,
  TimeBlockDeleteHandler,
];
