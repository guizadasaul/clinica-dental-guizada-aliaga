import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  Appointment,
  AppointmentStatus,
} from '../../appointments/domain/Appointment.js';
import { AppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import type { IAppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository.js';
import type { ITreatmentRepository } from '../../treatments/domain/TreatmentRepository.js';
import { PaymentGateway, QrStatus } from '../domain/PaymentGateway.js';
import type {
  PaymentGateway as IPaymentGateway,
  QrStatusResult,
} from '../domain/PaymentGateway.js';
import { BookingConfirmationRepository } from '../domain/BookingConfirmationRepository.js';
import type {
  ConfirmBookingData,
  IBookingConfirmationRepository,
} from '../domain/BookingConfirmationRepository.js';
import { NotificationEvents } from '../../notifications/application/notification-events.service';

/**
 * El QR de una reserva se genera con vencimiento el mismo día (dueDate), así
 * que pasado un día del fin del hold BANECO ya no lo cobra aunque no haya
 * podido anularlo.
 */
export const QR_PAYABLE_WINDOW_MS = 24 * 60 * 60_000;

/**
 * Ningún pago de una reserva web queda suelto: cada QR termina pagado y
 * registrado (paciente, consulta y pago en su presupuesto) o confirmado por
 * BANECO como imposible de pagar. Lo usan el webhook y la página del paciente
 * (settle), y el vencimiento del hold y su barrido (close).
 */
@Injectable()
export class BookingPaymentSettler {
  private readonly logger = new Logger(BookingPaymentSettler.name);

  constructor(
    @Inject(PaymentGateway) private readonly gateway: IPaymentGateway,
    @Inject(AppointmentRepository)
    private readonly appointmentRepo: IAppointmentRepository,
    @Inject(TreatmentRepository)
    private readonly treatmentRepo: ITreatmentRepository,
    @Inject(BookingConfirmationRepository)
    private readonly confirmationRepo: IBookingConfirmationRepository,
    private readonly notificationEvents: NotificationEvents,
  ) {}

  /**
   * true si la reserva tiene un QR sin pago registrado: retenida, o vencida
   * (un pago puede llegar después de que el hold venció).
   */
  static awaitsPayment(appointment: Appointment): boolean {
    return (
      appointment.banecoQrId !== null &&
      appointment.paidAt === null &&
      (appointment.status === AppointmentStatus.HELD ||
        appointment.status === AppointmentStatus.EXPIRED)
    );
  }

  /**
   * Pregunta a BANECO (la única fuente de verdad: el webhook es solo un aviso)
   * y, si el QR está pagado, registra el pago, aunque el hold ya haya vencido.
   */
  async settle(appointment: Appointment): Promise<void> {
    if (!BookingPaymentSettler.awaitsPayment(appointment)) {
      return;
    }
    const status = await this.gateway.getQrStatus(appointment.banecoQrId!);
    if (status.status === QrStatus.PAID) {
      await this.record(appointment, status);
    }
  }

  /**
   * Cierra el QR de una reserva cuyo hold venció, sin perder un pago:
   * 1. pregunta a BANECO: pagado → se registra; anulado → se cierra;
   * 2. si sigue pendiente, lo anula en BANECO y recién entonces lo cierra;
   * 3. si BANECO no lo anula, vuelve a preguntar: pagado → se registra. Si no,
   *    la reserva queda como estaba y el barrido lo reintenta (pasado un día
   *    el QR ya venció en BANECO y se cierra igual).
   * Un error de BANECO no se propaga: lo retoma el próximo barrido.
   */
  async close(appointmentId: string, now: Date = new Date()): Promise<void> {
    const appointment = await this.appointmentRepo.findById(appointmentId);
    if (!appointment || appointment.paidAt) {
      return;
    }
    if (appointment.status === AppointmentStatus.HELD) {
      if (appointment.isHoldActive(now)) {
        return;
      }
      if (!appointment.banecoQrId) {
        await this.appointmentRepo.markExpired(appointment.id);
        return;
      }
    } else if (
      !BookingPaymentSettler.awaitsPayment(appointment) ||
      appointment.banecoQrImage === null
    ) {
      // Vencida con el QR ya cerrado (sin imagen): no hay nada que revisar.
      return;
    }

    try {
      await this.closeQr(appointment, now);
    } catch (error) {
      this.logger.warn(
        `No se pudo cerrar con BANECO el QR ${appointment.banecoQrId} (appointmentId=${appointment.id}); se reintenta en el próximo barrido`,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  private async closeQr(appointment: Appointment, now: Date): Promise<void> {
    const qrId = appointment.banecoQrId!;
    const before = await this.gateway.getQrStatus(qrId);
    if (await this.resolve(appointment, before)) {
      return;
    }

    try {
      await this.gateway.cancelQr(qrId);
    } catch (error) {
      // Pudo haberse pagado justo antes: BANECO no anula un QR pagado.
      const after = await this.gateway.getQrStatus(qrId);
      if (await this.resolve(appointment, after)) {
        return;
      }
      const expiredFor =
        now.getTime() - (appointment.holdExpiresAt?.getTime() ?? 0);
      if (expiredFor > QR_PAYABLE_WINDOW_MS) {
        this.logger.warn(
          `BANECO no anuló el QR ${qrId}, pero ya venció sin pago: se cierra (appointmentId=${appointment.id})`,
        );
        await this.appointmentRepo.markExpired(appointment.id);
        return;
      }
      throw error;
    }
    await this.appointmentRepo.markExpired(appointment.id);
  }

  /** Pagado → se registra; anulado → se cierra. false: sigue pendiente. */
  private async resolve(
    appointment: Appointment,
    status: QrStatusResult,
  ): Promise<boolean> {
    if (status.status === QrStatus.PAID) {
      await this.record(appointment, status);
      return true;
    }
    if (status.status === QrStatus.CANCELLED) {
      await this.appointmentRepo.markExpired(appointment.id);
      return true;
    }
    return false;
  }

  private async record(
    appointment: Appointment,
    status: QrStatusResult,
  ): Promise<void> {
    if (
      !appointment.guestFirstName ||
      !appointment.guestLastNamePaternal ||
      !appointment.guestPhone
    ) {
      // El checkout exige los datos antes de generar el QR: no debería pasar.
      // Sin nombre no hay a quién registrarle el pago; queda abierto y a la vista.
      this.logger.error(
        `Pago confirmado pero faltan datos de contacto del guest. appointmentId=${appointment.id}`,
      );
      return;
    }

    // CLI-257: la línea del presupuesto lleva el tratamiento de la cita o, si
    // no tiene, la consulta por defecto (la que se cobró al reservar).
    const treatmentId =
      appointment.treatmentId ??
      (await this.treatmentRepo.findDefaultConsultation())?.id ??
      null;
    const data: ConfirmBookingData = {
      appointmentId: appointment.id,
      paidAt: status.payment?.paidAt ?? new Date(),
      amount: appointment.paymentAmount ?? status.payment?.amount ?? 0,
      qrId: appointment.banecoQrId!,
      guestFirstName: appointment.guestFirstName,
      guestLastNamePaternal: appointment.guestLastNamePaternal,
      guestLastNameMaternal: appointment.guestLastNameMaternal,
      guestPhone: appointment.guestPhone,
      guestEmail: appointment.guestEmail,
      treatmentId,
    };

    if (appointment.status === AppointmentStatus.HELD) {
      const confirmed = await this.confirmationRepo.confirmPaidBooking(data);
      if (!confirmed) {
        this.logger.debug(
          `Confirmación duplicada ignorada para appointmentId=${appointment.id}`,
        );
        return;
      }
      // Aviso push al doctor (nueva cita) y al paciente con cuenta (pago).
      void this.notificationEvents.bookingConfirmed(appointment.id);
      return;
    }

    const late = await this.confirmationRepo.recordLatePayment(data);
    if (!late) {
      return;
    }
    this.logger.warn(
      `Pago tardío registrado: appointmentId=${appointment.id} qrId=${appointment.banecoQrId} ${late.slotKept ? 'cita confirmada' : 'sin horario, hay que darle otra hora'}`,
    );
    if (!late.slotKept) {
      void this.notificationEvents.latePaymentWithoutSlot(appointment.id);
    } else if (appointment.appointmentDatetime.getTime() > Date.now()) {
      // Una cita ya pasada no es "nueva" para nadie: solo avisa las que vienen.
      void this.notificationEvents.bookingConfirmed(appointment.id);
    }
  }
}
