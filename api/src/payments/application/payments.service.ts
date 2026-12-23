import {
  ConflictException,
  GoneException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AppointmentStatus } from '../../appointments/domain/Appointment.js';
import { AppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import type { IAppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository.js';
import type { ITreatmentRepository } from '../../treatments/domain/TreatmentRepository.js';
import { PaymentGateway } from '../domain/PaymentGateway.js';
import type { PaymentGateway as IPaymentGateway } from '../domain/PaymentGateway.js';
import { HoldExpiryScheduler } from './hold-expiry-scheduler.service.js';
import { BookingPaymentSettler } from './booking-payment-settler.service.js';
import { QrChargeReconciler } from '../../finances/application/qr-charge-reconciler.service.js';

export interface CheckoutResult {
  qrId: string;
  qrImageBase64: string;
  amount: number;
  holdExpiresAt: string;
}

export interface PublicStatusResult {
  status: string;
  paid: boolean;
  holdExpiresAt: string | null;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    @Inject(PaymentGateway) private readonly gateway: IPaymentGateway,
    @Inject(AppointmentRepository)
    private readonly appointmentRepo: IAppointmentRepository,
    @Inject(TreatmentRepository)
    private readonly treatmentRepo: ITreatmentRepository,
    private readonly holdExpiryScheduler: HoldExpiryScheduler,
    private readonly settler: BookingPaymentSettler,
    private readonly qrChargeReconciler: QrChargeReconciler,
  ) {}

  async checkout(appointmentId: string): Promise<CheckoutResult> {
    const appointment = await this.appointmentRepo.findById(appointmentId);
    if (!appointment) {
      throw new NotFoundException('Cita no encontrada');
    }
    if (appointment.status !== AppointmentStatus.HELD) {
      throw new ConflictException(
        'Esta cita no está en estado de reserva pendiente de pago',
      );
    }
    if (!appointment.isHoldActive()) {
      throw new GoneException('El horario reservado ya venció');
    }
    // Sin nombre y teléfono no habría a quién registrarle el pago.
    if (
      !appointment.guestFirstName ||
      !appointment.guestLastNamePaternal ||
      !appointment.guestPhone
    ) {
      throw new ConflictException('Completa tus datos antes de pagar.');
    }

    // Idempotente: si ya se generó un QR para este hold, se devuelve el mismo (no se vuelve a llamar a BANECO).
    if (
      appointment.banecoQrId &&
      appointment.banecoQrImage &&
      appointment.paymentAmount !== null
    ) {
      this.holdExpiryScheduler.scheduleExpiry(
        appointmentId,
        appointment.holdExpiresAt!,
      );
      return {
        qrId: appointment.banecoQrId,
        qrImageBase64: appointment.banecoQrImage,
        amount: appointment.paymentAmount,
        holdExpiresAt: appointment.holdExpiresAt!.toISOString(),
      };
    }

    const consultation = await this.treatmentRepo.findDefaultConsultation();
    if (!consultation) {
      throw new ServiceUnavailableException(
        'No hay un tratamiento de consulta configurado para cobrar la reserva',
      );
    }

    const transactionId = `CGA-${appointmentId.slice(0, 8)}-${Date.now().toString(36)}`;
    const qr = await this.gateway.generateQr({
      transactionId,
      amount: consultation.basePrice,
      description: 'Consulta inicial - Clínica Dental Guizada-Aliaga',
      dueDate: new Date(),
    });

    const updated = await this.appointmentRepo.attachQr(appointmentId, {
      qrId: qr.qrId,
      qrImage: qr.qrImageBase64,
      amount: consultation.basePrice,
    });
    if (!updated) {
      throw new GoneException('El horario reservado ya venció');
    }

    this.holdExpiryScheduler.scheduleExpiry(
      appointmentId,
      updated.holdExpiresAt!,
    );

    return {
      qrId: qr.qrId,
      qrImageBase64: qr.qrImageBase64,
      amount: consultation.basePrice,
      holdExpiresAt: updated.holdExpiresAt!.toISOString(),
    };
  }

  /** POST /payments/baneco/webhook — solo un disparador, nunca la fuente de verdad. */
  async handleBanecoNotification(qrId: string): Promise<void> {
    const appointment = await this.appointmentRepo.findByQrId(qrId);
    if (!appointment) {
      // CLI-220: puede ser el QR de un presupuesto (doctor o paciente).
      if (await this.qrChargeReconciler.reconcileByQrId(qrId)) {
        return;
      }
      this.logger.debug(`Webhook de BANECO para un qrId desconocido: ${qrId}`);
      return;
    }
    await this.settler.settle(appointment);
  }

  /** GET /public/appointments/:id/status — reverifica contra BANECO en cada consulta mientras el QR no tenga un pago registrado (también con el hold vencido: el pago pudo llegar al límite). */
  async getPublicStatus(appointmentId: string): Promise<PublicStatusResult> {
    let appointment = await this.appointmentRepo.findById(appointmentId);
    if (!appointment) {
      throw new NotFoundException('Cita no encontrada');
    }

    if (BookingPaymentSettler.awaitsPayment(appointment)) {
      await this.settler.settle(appointment);
      appointment =
        (await this.appointmentRepo.findById(appointmentId)) ?? appointment;
    }

    return {
      status: appointment.status,
      paid: appointment.status === AppointmentStatus.CONFIRMED,
      holdExpiresAt: appointment.holdExpiresAt?.toISOString() ?? null,
    };
  }
}
