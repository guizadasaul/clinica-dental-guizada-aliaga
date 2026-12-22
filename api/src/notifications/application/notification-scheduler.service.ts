import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { NotificationDispatchRepository } from '../domain/NotificationDispatchRepository';
import type { INotificationDispatchRepository } from '../domain/NotificationDispatchRepository';
import { NotificationRecipientsRepository } from '../domain/NotificationRecipientsRepository';
import type {
  AppointmentNotice,
  INotificationRecipientsRepository,
} from '../domain/NotificationRecipientsRepository';
import type { PushMessage } from '../domain/PushMessage';
import { UserNotifier } from './user-notifier.service';
import {
  clinicDateKey,
  clinicDayStart,
  dailySummaryForDoctor,
  reminderDayBefore,
  reminderSoon,
} from './notification-messages';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
/** El recordatorio corto sale hasta 2 h antes de la cita. */
export const SOON_REMINDER_MS = 2 * HOUR_MS;
/** Cuánto se guardan las marcas de avisos ya enviados. */
export const DISPATCH_RETENTION_DAYS = 30;

/**
 * Avisos programados, en la hora de Bolivia:
 * - 7:00: a cada doctor, cuántas citas tiene hoy y a qué hora es la primera.
 * - 18:00: a cada paciente con cita mañana, el recordatorio del día anterior.
 * - Cada 5 min: el recordatorio de 2 h antes. No sale si la cita se agendó
 *   con menos de 2 h de anticipación (el paciente ya recibió «Tienes una cita
 *   nueva» o la reservó él mismo).
 * Cada aviso se reserva en notification_dispatches antes de salir: un cron
 * repetido o un reinicio no lo manda dos veces. La clave lleva la hora de la
 * cita, así que reprogramarla habilita un recordatorio nuevo.
 * ScheduleModule.forRoot() ya está registrado en PaymentsModule y descubre
 * los @Cron de toda la app.
 */
@Injectable()
export class NotificationScheduler {
  private readonly logger = new Logger(NotificationScheduler.name);

  constructor(
    @Inject(NotificationRecipientsRepository)
    private readonly recipients: INotificationRecipientsRepository,
    @Inject(NotificationDispatchRepository)
    private readonly dispatches: INotificationDispatchRepository,
    private readonly notifier: UserNotifier,
  ) {}

  @Cron('0 0 7 * * *', { timeZone: 'America/La_Paz' })
  async sendDailySummaries(now: Date = new Date()): Promise<number> {
    if (!this.notifier.isEnabled()) return 0;
    const today = clinicDateKey(now);
    const from = clinicDayStart(today);
    const appointments = await this.recipients.findConfirmedAppointments(
      from,
      new Date(from.getTime() + DAY_MS),
    );
    const byDoctor = new Map<string, AppointmentNotice[]>();
    for (const appointment of appointments) {
      const list = byDoctor.get(appointment.doctorUserId) ?? [];
      list.push(appointment);
      byDoctor.set(appointment.doctorUserId, list);
    }
    let sent = 0;
    for (const [doctorUserId, list] of byDoctor) {
      list.sort((a, b) => a.start.getTime() - b.start.getTime());
      sent += await this.sendOnce(
        `daily-summary:${doctorUserId}:${today}`,
        doctorUserId,
        dailySummaryForDoctor(list),
      );
    }
    return sent;
  }

  @Cron('0 0 18 * * *', { timeZone: 'America/La_Paz' })
  async sendDayBeforeReminders(now: Date = new Date()): Promise<number> {
    if (!this.notifier.isEnabled()) return 0;
    const tomorrow = clinicDayStart(
      clinicDateKey(new Date(now.getTime() + DAY_MS)),
    );
    const appointments = await this.recipients.findConfirmedAppointments(
      tomorrow,
      new Date(tomorrow.getTime() + DAY_MS),
    );
    let sent = 0;
    for (const appointment of appointments) {
      sent += await this.sendOnce(
        `reminder-1d:${appointment.id}:${appointment.start.toISOString()}`,
        appointment.patientUserId,
        reminderDayBefore(appointment),
      );
    }
    return sent;
  }

  @Cron('0 */5 * * * *')
  async sendSoonReminders(now: Date = new Date()): Promise<number> {
    if (!this.notifier.isEnabled()) return 0;
    const appointments = await this.recipients.findConfirmedAppointments(
      now,
      new Date(now.getTime() + SOON_REMINDER_MS),
    );
    let sent = 0;
    for (const appointment of appointments) {
      const bookedEarly =
        appointment.start.getTime() - appointment.createdAt.getTime() >=
        SOON_REMINDER_MS;
      if (!bookedEarly) continue;
      sent += await this.sendOnce(
        `reminder-2h:${appointment.id}:${appointment.start.toISOString()}`,
        appointment.patientUserId,
        reminderSoon(appointment),
      );
    }
    return sent;
  }

  @Cron('0 15 4 * * *', { timeZone: 'America/La_Paz' })
  async purgeOldDispatches(now: Date = new Date()): Promise<number> {
    return this.dispatches.purgeBefore(
      new Date(now.getTime() - DISPATCH_RETENTION_DAYS * DAY_MS),
    );
  }

  /** Reserva la clave y manda; sin destinatario no reserva nada. */
  private async sendOnce(
    dedupKey: string,
    userId: string | null,
    message: PushMessage,
  ): Promise<number> {
    if (!userId) return 0;
    try {
      if (!(await this.dispatches.claim(dedupKey))) return 0;
      return await this.notifier.notifyUsers([userId], message);
    } catch (error) {
      this.logger.error(
        `No se pudo mandar el aviso programado ${dedupKey}`,
        error instanceof Error ? error.stack : String(error),
      );
      return 0;
    }
  }
}
