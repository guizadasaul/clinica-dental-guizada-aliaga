import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { AppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import type { IAppointmentRepository } from '../../appointments/domain/AppointmentRepository.js';
import { BookingPaymentSettler } from './booking-payment-settler.service.js';

const SWEEP_NAME = 'booking-qr-sweep';
const DEFAULT_SWEEP_INTERVAL_MS = 2 * 60_000;
/** Cuántas reservas revisa con BANECO cada barrido, las más nuevas primero. */
export const SWEEP_BATCH = 25;

function timeoutName(appointmentId: string): string {
  return `qr-expiry-${appointmentId}`;
}

/**
 * Cierra el QR de BANECO exactamente cuando vence el hold (CLI-24) — un timer
 * preciso por reserva, para no dejar ninguna ventana en la que el QR siga
 * escaneable después de vencer el hold. El cierre nunca pierde un pago: si
 * BANECO ya lo cobró, lo registra (BookingPaymentSettler.close).
 *
 * onApplicationBootstrap reconcilia: si el backend se reinicia con holds
 * pendientes, reprograma el timer restante para cada uno (o cierra al toque
 * si ya venció mientras el proceso estaba caído).
 *
 * Además, un barrido cada 2 minutos retoma lo que el timer no pudo cerrar
 * (BANECO caído o sin responder) y las reservas vencidas de antes de este
 * cierre seguro cuyo QR nunca se revisó. BOOKING_QR_SWEEP_INTERVAL_MS=0 lo
 * apaga (el timer sigue).
 */
@Injectable()
export class HoldExpiryScheduler
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger(HoldExpiryScheduler.name);
  private sweeping = false;

  constructor(
    @Inject(AppointmentRepository)
    private readonly appointmentRepo: IAppointmentRepository,
    private readonly settler: BookingPaymentSettler,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const pending = await this.appointmentRepo.findHeldWithQr();
    for (const appointment of pending) {
      if (appointment.holdExpiresAt) {
        this.scheduleExpiry(appointment.id, appointment.holdExpiresAt);
      }
    }
    if (pending.length > 0) {
      this.logger.log(
        `Reconciliados ${pending.length} hold(s) con QR pendiente al arrancar`,
      );
    }

    const intervalMs = Number(
      process.env.BOOKING_QR_SWEEP_INTERVAL_MS ?? DEFAULT_SWEEP_INTERVAL_MS,
    );
    if (Number.isFinite(intervalMs) && intervalMs > 0) {
      const interval = setInterval(() => {
        void this.sweep();
      }, intervalMs);
      this.schedulerRegistry.addInterval(SWEEP_NAME, interval);
    }
  }

  onApplicationShutdown(): void {
    if (this.schedulerRegistry.doesExist('interval', SWEEP_NAME)) {
      this.schedulerRegistry.deleteInterval(SWEEP_NAME);
    }
  }

  /** Programa (o reprograma) el cierre exacto del QR para cuando venza este hold. */
  scheduleExpiry(appointmentId: string, holdExpiresAt: Date): void {
    const name = timeoutName(appointmentId);
    if (this.schedulerRegistry.doesExist('timeout', name)) {
      this.schedulerRegistry.deleteTimeout(name);
    }

    const delayMs = Math.max(0, holdExpiresAt.getTime() - Date.now());
    const timeout = setTimeout(() => {
      this.schedulerRegistry.deleteTimeout(name);
      // Un timer de Node puede disparar un milisegundo antes: se cierra con la
      // hora del vencimiento como mínimo, para no dejar el hold "vigente".
      const now = new Date(Math.max(Date.now(), holdExpiresAt.getTime()));
      void this.settler.close(appointmentId, now);
    }, delayMs);
    this.schedulerRegistry.addTimeout(name, timeout);
  }

  /**
   * Un barrido. Nunca dos a la vez; un error con una reserva no corta el
   * resto (el cierre ya registra los suyos y se reintenta en el próximo).
   */
  async sweep(now: Date = new Date()): Promise<void> {
    if (this.sweeping) {
      return;
    }
    this.sweeping = true;
    try {
      const open = await this.appointmentRepo.findUnsettledQrBookings(
        now,
        SWEEP_BATCH,
      );
      for (const appointment of open) {
        await this.settler.close(appointment.id, now);
      }
    } catch (error) {
      this.logger.warn(
        'No se pudieron revisar las reservas con QR sin cerrar',
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      this.sweeping = false;
    }
  }
}
