import { NotificationEvents } from './notification-events.service';
import type { UserNotifier } from './user-notifier.service';
import type {
  AppointmentNotice,
  QrChargeNotice,
} from '../domain/NotificationRecipientsRepository';

const NOW = new Date('2026-12-22T16:00:00Z');

const APPOINTMENT: AppointmentNotice = {
  id: 'appt-1',
  start: new Date('2026-12-23T14:30:00Z'),
  createdAt: new Date('2026-12-20T12:00:00Z'),
  doctorUserId: 'doctor-1',
  doctorName: 'Dra. Marylu Aliaga',
  patientUserId: 'user-1',
  patientName: 'Juan Pérez',
  paymentAmount: 250,
};

const CHARGE: QrChargeNotice = {
  id: 'charge-1',
  amount: 350,
  origin: 'patient',
  patientUserId: 'user-1',
  patientName: 'Juan Pérez',
  doctorUserId: 'doctor-1',
};

function setup(enabled = true) {
  const recipients = {
    findAppointment: jest.fn().mockResolvedValue(APPOINTMENT),
    findQrCharge: jest.fn().mockResolvedValue(CHARGE),
    findQuote: jest
      .fn()
      .mockResolvedValue({ id: 'quote-1', patientUserId: 'user-1' }),
    findConfirmedAppointments: jest.fn(),
    findAdminUserIds: jest.fn().mockResolvedValue(['admin-1']),
    findUserName: jest.fn().mockResolvedValue('Dra. Ana Rojas'),
  };
  const notifier = {
    isEnabled: jest.fn().mockReturnValue(enabled),
    notifyUsers: jest.fn().mockResolvedValue(1),
  };
  const events = new NotificationEvents(
    recipients,
    notifier as unknown as UserNotifier,
  );
  return { events, recipients, notifier };
}

const sentTo = (notifier: { notifyUsers: jest.Mock }) =>
  notifier.notifyUsers.mock.calls.map(
    ([ids, message]: [string[], { title: string }]) => [ids, message.title],
  );

describe('NotificationEvents', () => {
  it('reserva pagada: avisa al doctor y al paciente', async () => {
    const { events, notifier } = setup();

    await events.bookingConfirmed('appt-1', NOW);

    expect(sentTo(notifier)).toEqual([
      [['doctor-1'], 'Nueva cita reservada'],
      [['user-1'], 'Pago confirmado'],
    ]);
  });

  it('pago tardío sin horario: avisa solo al doctor', async () => {
    const { events, notifier } = setup();

    await events.latePaymentWithoutSlot('appt-1');

    expect(sentTo(notifier)).toEqual([
      [['doctor-1'], 'Pago recibido sin horario'],
    ]);
  });

  it.each([
    ['appointmentScheduled', 'Tienes una cita nueva'],
    ['appointmentRescheduled', 'Tu cita cambió de horario'],
    ['appointmentCancelled', 'Tu cita fue cancelada'],
  ] as const)('%s avisa solo al paciente', async (method, title) => {
    const { events, notifier } = setup();

    await events[method]('appt-1', NOW);

    expect(sentTo(notifier)).toEqual([[['user-1'], title]]);
  });

  it('una cita sin ficha (reserva sin cuenta) no le avisa a nadie', async () => {
    const { events, recipients, notifier } = setup();
    recipients.findAppointment.mockResolvedValue({
      ...APPOINTMENT,
      patientUserId: null,
    });

    await events.appointmentRescheduled('appt-1', NOW);

    expect(notifier.notifyUsers).not.toHaveBeenCalled();
  });

  it('una cita o un cobro que ya no existe no avisa nada', async () => {
    const { events, recipients, notifier } = setup();
    recipients.findAppointment.mockResolvedValue(null);
    recipients.findQrCharge.mockResolvedValue(null);
    recipients.findQuote.mockResolvedValue(null);

    await events.bookingConfirmed('x', NOW);
    await events.latePaymentWithoutSlot('x');
    await events.appointmentCancelled('x', NOW);
    await events.qrChargePaid('x');
    await events.quoteShared('x');

    expect(notifier.notifyUsers).not.toHaveBeenCalled();
  });

  it('presupuesto compartido: al paciente', async () => {
    const { events, notifier } = setup();

    await events.quoteShared('quote-1');

    expect(sentTo(notifier)).toEqual([
      [['user-1'], 'Tienes un presupuesto nuevo'],
    ]);
  });

  it('QR que generó el paciente: confirma al paciente y avisa al doctor', async () => {
    const { events, notifier } = setup();

    await events.qrChargePaid('charge-1');

    expect(sentTo(notifier)).toEqual([
      [['user-1'], 'Pago confirmado'],
      [['doctor-1'], 'Pago recibido'],
    ]);
  });

  it('QR que generó el doctor: solo la confirmación al paciente', async () => {
    const { events, recipients, notifier } = setup();
    recipients.findQrCharge.mockResolvedValue({ ...CHARGE, origin: 'doctor' });

    await events.qrChargePaid('charge-1');

    expect(sentTo(notifier)).toEqual([[['user-1'], 'Pago confirmado']]);
  });

  it('comentario nuevo y doctor activado: a los administradores', async () => {
    const { events, recipients, notifier } = setup();

    await events.testimonialSubmitted('Laura');
    await events.doctorActivated('doctor-9');

    expect(recipients.findUserName).toHaveBeenCalledWith('doctor-9');
    expect(sentTo(notifier)).toEqual([
      [['admin-1'], 'Comentario por aprobar'],
      [['admin-1'], 'Cuenta activada'],
    ]);
  });

  it('con los avisos apagados no consulta la base', async () => {
    const { events, recipients, notifier } = setup(false);

    await events.bookingConfirmed('appt-1', NOW);
    await events.testimonialSubmitted('Laura');

    expect(recipients.findAppointment).not.toHaveBeenCalled();
    expect(recipients.findAdminUserIds).not.toHaveBeenCalled();
    expect(notifier.notifyUsers).not.toHaveBeenCalled();
  });

  it('nunca lanza: un error queda en el log y la operación sigue', async () => {
    const { events, recipients } = setup();
    recipients.findAppointment.mockRejectedValue(new Error('sin conexión'));
    recipients.findAdminUserIds.mockRejectedValue('raro');

    await expect(events.bookingConfirmed('appt-1')).resolves.toBeUndefined();
    await expect(events.testimonialSubmitted('Laura')).resolves.toBeUndefined();
  });
});
