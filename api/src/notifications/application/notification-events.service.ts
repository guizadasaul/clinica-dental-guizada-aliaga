import { Inject, Injectable, Logger } from '@nestjs/common';
import { NotificationRecipientsRepository } from '../domain/NotificationRecipientsRepository';
import type {
  AppointmentNotice,
  INotificationRecipientsRepository,
} from '../domain/NotificationRecipientsRepository';
import type { PushMessage } from '../domain/PushMessage';
import { UserNotifier } from './user-notifier.service';
import * as messages from './notification-messages';

/**
 * Avisos push de lo que pasa en la clínica. Cada módulo llama al método de su
 * evento DESPUÉS de guardar su cambio, sin esperar: `void events.x(id)`.
 * Ningún método lanza; si algo falla queda en el log y la operación que lo
 * disparó sigue como si nada.
 */
@Injectable()
export class NotificationEvents {
  private readonly logger = new Logger(NotificationEvents.name);

  constructor(
    @Inject(NotificationRecipientsRepository)
    private readonly recipients: INotificationRecipientsRepository,
    private readonly notifier: UserNotifier,
  ) {}

  /** Reserva web pagada: al doctor, y al paciente si tiene cuenta. */
  bookingConfirmed(appointmentId: string, now = new Date()): Promise<void> {
    return this.safely('reserva pagada', async () => {
      const appointment = await this.recipients.findAppointment(appointmentId);
      if (!appointment) return;
      await Promise.all([
        this.notifier.notifyUsers(
          [appointment.doctorUserId],
          messages.bookingForDoctor(appointment, now),
        ),
        this.notifier.notifyUsers(
          [appointment.patientUserId],
          messages.bookingPaidForPatient(appointment, now),
        ),
      ]);
    });
  }

  /**
   * Una reserva web se pagó cuando ya había vencido y su horario lo tenía
   * otra cita: el pago quedó registrado, pero el doctor tiene que darle otra
   * hora al paciente.
   */
  latePaymentWithoutSlot(appointmentId: string): Promise<void> {
    return this.safely('pago tardío sin horario', async () => {
      const appointment = await this.recipients.findAppointment(appointmentId);
      if (!appointment) return;
      await this.notifier.notifyUsers(
        [appointment.doctorUserId],
        messages.latePaymentWithoutSlotForDoctor(appointment),
      );
    });
  }

  /** El doctor le agendó una cita al paciente. */
  appointmentScheduled(appointmentId: string, now = new Date()): Promise<void> {
    return this.toPatientOfAppointment(
      'cita agendada',
      appointmentId,
      (appointment) =>
        messages.appointmentScheduledForPatient(appointment, now),
    );
  }

  appointmentRescheduled(
    appointmentId: string,
    now = new Date(),
  ): Promise<void> {
    return this.toPatientOfAppointment(
      'cita reprogramada',
      appointmentId,
      (appointment) =>
        messages.appointmentRescheduledForPatient(appointment, now),
    );
  }

  appointmentCancelled(appointmentId: string, now = new Date()): Promise<void> {
    return this.toPatientOfAppointment(
      'cita cancelada',
      appointmentId,
      (appointment) =>
        messages.appointmentCancelledForPatient(appointment, now),
    );
  }

  /** El doctor compartió un presupuesto con el paciente. */
  quoteShared(quoteId: string): Promise<void> {
    return this.safely('presupuesto compartido', async () => {
      const quote = await this.recipients.findQuote(quoteId);
      if (!quote) return;
      await this.notifier.notifyUsers(
        [quote.patientUserId],
        messages.quoteSharedForPatient(quote.id),
      );
    });
  }

  /**
   * Se pagó un QR de presupuesto. El paciente siempre recibe la confirmación;
   * el doctor, solo si el QR lo generó el paciente desde su panel (el que
   * genera el doctor lo cobra él mismo, delante del paciente).
   */
  qrChargePaid(chargeId: string): Promise<void> {
    return this.safely('pago QR', async () => {
      const charge = await this.recipients.findQrCharge(chargeId);
      if (!charge) return;
      await Promise.all([
        this.notifier.notifyUsers(
          [charge.patientUserId],
          messages.qrPaymentForPatient(charge),
        ),
        charge.origin === 'patient'
          ? this.notifier.notifyUsers(
              [charge.doctorUserId],
              messages.qrPaymentForDoctor(charge),
            )
          : Promise.resolve(0),
      ]);
    });
  }

  /** Alguien dejó un comentario en la landing: queda para moderar. */
  testimonialSubmitted(authorName: string): Promise<void> {
    return this.safely('comentario nuevo', async () => {
      const admins = await this.recipients.findAdminUserIds();
      await this.notifier.notifyUsers(
        admins,
        messages.testimonialForAdmin(authorName),
      );
    });
  }

  /** Un doctor invitado terminó de crear su cuenta. */
  doctorActivated(doctorUserId: string): Promise<void> {
    return this.safely('doctor activado', async () => {
      const [admins, name] = await Promise.all([
        this.recipients.findAdminUserIds(),
        this.recipients.findUserName(doctorUserId),
      ]);
      await this.notifier.notifyUsers(
        admins,
        messages.doctorActivatedForAdmin(name),
      );
    });
  }

  private toPatientOfAppointment(
    label: string,
    appointmentId: string,
    build: (appointment: AppointmentNotice) => PushMessage,
  ): Promise<void> {
    return this.safely(label, async () => {
      const appointment = await this.recipients.findAppointment(appointmentId);
      if (!appointment?.patientUserId) return;
      await this.notifier.notifyUsers(
        [appointment.patientUserId],
        build(appointment),
      );
    });
  }

  private async safely(label: string, run: () => Promise<void>): Promise<void> {
    if (!this.notifier.isEnabled()) {
      return;
    }
    try {
      await run();
    } catch (error) {
      this.logger.error(
        `No se pudo avisar: ${label}`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
