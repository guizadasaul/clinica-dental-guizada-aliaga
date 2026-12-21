import { NotificationScheduler } from './notification-scheduler.service';
import type { UserNotifier } from './user-notifier.service';
import type { AppointmentNotice } from '../domain/NotificationRecipientsRepository';

function appointment(overrides: Partial<AppointmentNotice>): AppointmentNotice {
  return {
    id: 'appt-1',
    start: new Date('2026-12-23T14:30:00Z'),
    createdAt: new Date('2026-12-01T12:00:00Z'),
    doctorUserId: 'doctor-1',
    doctorName: 'Dr. Ariel Guizada',
    patientUserId: 'user-1',
    patientName: 'Juan Pérez',
    paymentAmount: null,
    ...overrides,
  };
}

function setup(enabled = true) {
  const recipients = {
    findAppointment: jest.fn(),
    findQrCharge: jest.fn(),
    findQuote: jest.fn(),
    findConfirmedAppointments: jest.fn().mockResolvedValue([]),
    findAdminUserIds: jest.fn(),
    findUserName: jest.fn(),
  };
  const claimed = new Set<string>();
  const dispatches = {
    claim: jest.fn((key: string) => {
      if (claimed.has(key)) return Promise.resolve(false);
      claimed.add(key);
      return Promise.resolve(true);
    }),
    purgeBefore: jest.fn().mockResolvedValue(4),
  };
  const notifier = {
    isEnabled: jest.fn().mockReturnValue(enabled),
    notifyUsers: jest.fn().mockResolvedValue(1),
  };
  const scheduler = new NotificationScheduler(
    recipients,
    dispatches,
    notifier as unknown as UserNotifier,
  );
  return { scheduler, recipients, dispatches, notifier };
}

describe('NotificationScheduler', () => {
  describe('resumen del día (7:00)', () => {
    // 22/12/2026 7:00 en Bolivia.
    const NOW = new Date('2026-12-22T11:00:00Z');

    it('una vez por doctor, con sus citas de hoy ordenadas', async () => {
      const { scheduler, recipients, notifier } = setup();
      recipients.findConfirmedAppointments.mockResolvedValue([
        appointment({ id: 'b', start: new Date('2026-12-22T15:00:00Z') }),
        appointment({ id: 'a', start: new Date('2026-12-22T12:30:00Z') }),
        appointment({ id: 'c', doctorUserId: 'doctor-2' }),
      ]);

      await expect(scheduler.sendDailySummaries(NOW)).resolves.toBe(2);

      expect(recipients.findConfirmedAppointments).toHaveBeenCalledWith(
        new Date('2026-12-22T04:00:00Z'),
        new Date('2026-12-23T04:00:00Z'),
      );
      expect(notifier.notifyUsers).toHaveBeenCalledWith(['doctor-1'], {
        title: 'Tu día de hoy',
        body: 'Tienes 2 citas. La primera, a las 8:30.',
        url: '/dashboard?seccion=home',
        tag: 'daily-summary',
      });
      expect(notifier.notifyUsers).toHaveBeenCalledWith(
        ['doctor-2'],
        expect.objectContaining({ body: 'Tienes 1 cita, a las 10:30.' }),
      );
    });

    it('si el cron corre dos veces no repite el aviso', async () => {
      const { scheduler, recipients, notifier } = setup();
      recipients.findConfirmedAppointments.mockResolvedValue([
        appointment({ start: new Date('2026-12-22T12:30:00Z') }),
      ]);

      await scheduler.sendDailySummaries(NOW);
      await expect(scheduler.sendDailySummaries(NOW)).resolves.toBe(0);

      expect(notifier.notifyUsers).toHaveBeenCalledTimes(1);
    });
  });

  describe('recordatorio del día anterior (18:00)', () => {
    // 22/12/2026 18:00 en Bolivia.
    const NOW = new Date('2026-12-22T22:00:00Z');

    it('a cada paciente con cita mañana; las citas sin ficha se saltan', async () => {
      const { scheduler, recipients, notifier, dispatches } = setup();
      recipients.findConfirmedAppointments.mockResolvedValue([
        appointment({ id: 'a' }),
        appointment({ id: 'b', patientUserId: null }),
      ]);

      await expect(scheduler.sendDayBeforeReminders(NOW)).resolves.toBe(1);

      expect(recipients.findConfirmedAppointments).toHaveBeenCalledWith(
        new Date('2026-12-23T04:00:00Z'),
        new Date('2026-12-24T04:00:00Z'),
      );
      expect(notifier.notifyUsers).toHaveBeenCalledWith(
        ['user-1'],
        expect.objectContaining({ title: 'Tu cita es mañana' }),
      );
      expect(dispatches.claim).toHaveBeenCalledTimes(1);
      expect(dispatches.claim).toHaveBeenCalledWith(
        'reminder-1d:a:2026-12-23T14:30:00.000Z',
      );
    });

    it('una cita reprogramada (otra hora) recibe su recordatorio de nuevo', async () => {
      const { scheduler, recipients, notifier } = setup();
      recipients.findConfirmedAppointments.mockResolvedValueOnce([
        appointment({ id: 'a' }),
      ]);
      await scheduler.sendDayBeforeReminders(NOW);

      recipients.findConfirmedAppointments.mockResolvedValueOnce([
        appointment({ id: 'a', start: new Date('2026-12-23T18:00:00Z') }),
      ]);
      await scheduler.sendDayBeforeReminders(NOW);

      expect(notifier.notifyUsers).toHaveBeenCalledTimes(2);
    });
  });

  describe('recordatorio de 2 h antes (cada 5 min)', () => {
    const NOW = new Date('2026-12-23T12:40:00Z'); // 8:40 en Bolivia

    it('busca las citas de las próximas 2 h y salta las agendadas con poca anticipación', async () => {
      const { scheduler, recipients, notifier } = setup();
      recipients.findConfirmedAppointments.mockResolvedValue([
        appointment({ id: 'early' }),
        appointment({
          id: 'late',
          createdAt: new Date('2026-12-23T13:00:00Z'),
        }),
      ]);

      await expect(scheduler.sendSoonReminders(NOW)).resolves.toBe(1);

      expect(recipients.findConfirmedAppointments).toHaveBeenCalledWith(
        NOW,
        new Date('2026-12-23T14:40:00Z'),
      );
      expect(notifier.notifyUsers).toHaveBeenCalledTimes(1);
      expect(notifier.notifyUsers).toHaveBeenCalledWith(
        ['user-1'],
        expect.objectContaining({ title: 'Tu cita es hoy a las 10:30' }),
      );
    });
  });

  it('con los avisos apagados no consulta la base', async () => {
    const { scheduler, recipients } = setup(false);

    await expect(scheduler.sendDailySummaries()).resolves.toBe(0);
    await expect(scheduler.sendDayBeforeReminders()).resolves.toBe(0);
    await expect(scheduler.sendSoonReminders()).resolves.toBe(0);
    expect(recipients.findConfirmedAppointments).not.toHaveBeenCalled();
  });

  it('un error al reservar o mandar no corta el resto', async () => {
    const { scheduler, recipients, dispatches, notifier } = setup();
    recipients.findConfirmedAppointments.mockResolvedValue([
      appointment({ id: 'a' }),
      appointment({ id: 'b' }),
    ]);
    dispatches.claim
      .mockRejectedValueOnce(new Error('sin conexión'))
      .mockResolvedValueOnce(true);

    await expect(
      scheduler.sendDayBeforeReminders(new Date('2026-12-22T22:00:00Z')),
    ).resolves.toBe(1);
    expect(notifier.notifyUsers).toHaveBeenCalledTimes(1);
  });

  it('borra las marcas de más de 30 días', async () => {
    const { scheduler, dispatches } = setup();

    await expect(
      scheduler.purgeOldDispatches(new Date('2026-12-31T00:00:00Z')),
    ).resolves.toBe(4);
    expect(dispatches.purgeBefore).toHaveBeenCalledWith(
      new Date('2026-12-01T00:00:00Z'),
    );
  });
});
