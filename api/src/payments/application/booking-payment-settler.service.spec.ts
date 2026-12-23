import {
  BookingPaymentSettler,
  QR_PAYABLE_WINDOW_MS,
} from './booking-payment-settler.service';
import {
  Appointment,
  AppointmentStatus,
} from '../../appointments/domain/Appointment';
import type { IAppointmentRepository } from '../../appointments/domain/AppointmentRepository';
import type { ITreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import { QrStatus, type QrStatusResult } from '../domain/PaymentGateway';
import type { NotificationEvents } from '../../notifications/application/notification-events.service';

const NOW = new Date('2026-12-23T15:00:00.000Z');
const PAID_AT = new Date('2026-12-23T14:59:30.000Z');

interface Options {
  status?: string;
  qrId?: string | null;
  qrImage?: string | null;
  holdExpiresAt?: Date | null;
  paidAt?: Date | null;
  treatmentId?: string | null;
  guestFirstName?: string | null;
  start?: Date;
}

function appointment(options: Options = {}): Appointment {
  const qrId = options.qrId === undefined ? 'qr-1' : options.qrId;
  return new Appointment(
    'appt-1',
    null,
    options.treatmentId ?? null,
    options.start ?? new Date('2026-12-30T14:00:00.000Z'),
    30,
    options.status ?? AppointmentStatus.HELD,
    'public_web',
    options.guestFirstName === undefined ? 'Juana' : options.guestFirstName,
    'Perez',
    null,
    '+59170011122',
    null,
    options.holdExpiresAt === undefined
      ? new Date(NOW.getTime() - 1000)
      : options.holdExpiresAt,
    null,
    new Date('2026-12-23T14:45:00.000Z'),
    qrId,
    null,
    options.qrImage === undefined
      ? qrId
        ? 'qr-image'
        : null
      : options.qrImage,
    50,
    options.paidAt ?? null,
  );
}

const paid: QrStatusResult = {
  status: QrStatus.PAID,
  payment: {
    qrId: 'qr-1',
    transactionId: 't-1',
    amount: 50,
    currency: 'BOB',
    paidAt: PAID_AT,
    senderName: 'X',
  },
};
const pending: QrStatusResult = { status: QrStatus.PENDING, payment: null };
const cancelled: QrStatusResult = { status: QrStatus.CANCELLED, payment: null };

describe('BookingPaymentSettler', () => {
  const gateway = {
    generateQr: jest.fn(),
    getQrStatus: jest.fn(),
    cancelQr: jest.fn(),
  };
  const appointments = {
    findById: jest.fn(),
    markExpired: jest.fn(),
  };
  const treatments = { findDefaultConsultation: jest.fn() };
  const confirmations = {
    confirmPaidBooking: jest.fn(),
    recordLatePayment: jest.fn(),
  };
  const events = {
    bookingConfirmed: jest.fn(),
    latePaymentWithoutSlot: jest.fn(),
  };
  let settler: BookingPaymentSettler;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
    confirmations.confirmPaidBooking.mockResolvedValue({
      appointmentId: 'appt-1',
      patientId: 'patient-1',
      userId: 'user-1',
    });
    treatments.findDefaultConsultation.mockResolvedValue({ id: 'consulta' });
    settler = new BookingPaymentSettler(
      gateway,
      appointments as unknown as IAppointmentRepository,
      treatments as unknown as ITreatmentRepository,
      confirmations,
      events as unknown as NotificationEvents,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('awaitsPayment', () => {
    it('una reserva retenida o vencida con QR y sin pago todavía puede cobrarse', () => {
      expect(BookingPaymentSettler.awaitsPayment(appointment())).toBe(true);
      expect(
        BookingPaymentSettler.awaitsPayment(
          appointment({ status: AppointmentStatus.EXPIRED, qrImage: null }),
        ),
      ).toBe(true);
    });

    it('sin QR, ya pagada o confirmada no hay nada que cobrar', () => {
      expect(
        BookingPaymentSettler.awaitsPayment(appointment({ qrId: null })),
      ).toBe(false);
      expect(
        BookingPaymentSettler.awaitsPayment(appointment({ paidAt: PAID_AT })),
      ).toBe(false);
      expect(
        BookingPaymentSettler.awaitsPayment(
          appointment({ status: AppointmentStatus.CONFIRMED }),
        ),
      ).toBe(false);
    });
  });

  describe('settle', () => {
    it('pagado con la reserva retenida: confirma la cita con la consulta y avisa', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);

      await settler.settle(appointment({ treatmentId: 'treat-cita' }));

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledWith({
        appointmentId: 'appt-1',
        paidAt: PAID_AT,
        amount: 50,
        qrId: 'qr-1',
        guestFirstName: 'Juana',
        guestLastNamePaternal: 'Perez',
        guestLastNameMaternal: null,
        guestPhone: '+59170011122',
        guestEmail: null,
        treatmentId: 'treat-cita',
      });
      expect(events.bookingConfirmed).toHaveBeenCalledWith('appt-1');
    });

    it('pagado aunque el hold ya haya vencido: lo confirma igual, no lo deja para revisar a mano', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);

      await settler.settle(
        appointment({ holdExpiresAt: new Date(NOW.getTime() - 60_000) }),
      );

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledTimes(1);
    });

    it('sin tratamiento en la cita, la línea lleva la consulta por defecto', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);

      await settler.settle(appointment());

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledWith(
        expect.objectContaining({ treatmentId: 'consulta' }),
      );
    });

    it('sin consulta configurada confirma igual, sin línea', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);
      treatments.findDefaultConsultation.mockResolvedValue(null);

      await settler.settle(appointment());

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledWith(
        expect.objectContaining({ treatmentId: null }),
      );
    });

    it('sin la fecha de pago de BANECO usa la hora actual', async () => {
      gateway.getQrStatus.mockResolvedValue({
        status: QrStatus.PAID,
        payment: null,
      });

      await settler.settle(appointment());

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledWith(
        expect.objectContaining({ paidAt: NOW, amount: 50 }),
      );
    });

    it('un aviso repetido no confirma dos veces ni vuelve a avisar', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);
      confirmations.confirmPaidBooking.mockResolvedValue(null);

      await settler.settle(appointment());

      expect(events.bookingConfirmed).not.toHaveBeenCalled();
    });

    it('pendiente en BANECO: no registra nada', async () => {
      gateway.getQrStatus.mockResolvedValue(pending);

      await settler.settle(appointment());

      expect(confirmations.confirmPaidBooking).not.toHaveBeenCalled();
      expect(confirmations.recordLatePayment).not.toHaveBeenCalled();
    });

    it('sin QR o ya pagada no le pregunta a BANECO', async () => {
      await settler.settle(appointment({ qrId: null }));
      await settler.settle(appointment({ paidAt: PAID_AT }));

      expect(gateway.getQrStatus).not.toHaveBeenCalled();
    });

    it('sin los datos del invitado no puede registrar a nadie: no confirma', async () => {
      gateway.getQrStatus.mockResolvedValue(paid);

      await settler.settle(appointment({ guestFirstName: null }));

      expect(confirmations.confirmPaidBooking).not.toHaveBeenCalled();
    });

    describe('pagada con la reserva ya vencida', () => {
      const expired = (start?: Date) =>
        appointment({ status: AppointmentStatus.EXPIRED, start });

      it('el horario seguía libre: queda confirmada y, si es a futuro, avisa como una reserva nueva', async () => {
        gateway.getQrStatus.mockResolvedValue(paid);
        confirmations.recordLatePayment.mockResolvedValue({
          appointmentId: 'appt-1',
          patientId: 'patient-1',
          userId: 'user-1',
          slotKept: true,
        });

        await settler.settle(expired());

        expect(confirmations.recordLatePayment).toHaveBeenCalledWith(
          expect.objectContaining({ appointmentId: 'appt-1', amount: 50 }),
        );
        expect(confirmations.confirmPaidBooking).not.toHaveBeenCalled();
        expect(events.bookingConfirmed).toHaveBeenCalledWith('appt-1');
        expect(events.latePaymentWithoutSlot).not.toHaveBeenCalled();
      });

      it('una cita ya pasada se registra sin avisar como nueva', async () => {
        gateway.getQrStatus.mockResolvedValue(paid);
        confirmations.recordLatePayment.mockResolvedValue({
          appointmentId: 'appt-1',
          patientId: 'patient-1',
          userId: 'user-1',
          slotKept: true,
        });

        await settler.settle(expired(new Date('2026-12-01T14:00:00.000Z')));

        expect(confirmations.recordLatePayment).toHaveBeenCalled();
        expect(events.bookingConfirmed).not.toHaveBeenCalled();
      });

      it('el horario ya lo tenía otra cita: el pago queda registrado y se le avisa al doctor que le dé otra hora', async () => {
        gateway.getQrStatus.mockResolvedValue(paid);
        confirmations.recordLatePayment.mockResolvedValue({
          appointmentId: 'appt-1',
          patientId: 'patient-1',
          userId: 'user-1',
          slotKept: false,
        });

        await settler.settle(expired());

        expect(events.latePaymentWithoutSlot).toHaveBeenCalledWith('appt-1');
        expect(events.bookingConfirmed).not.toHaveBeenCalled();
      });

      it('si otro proceso ya lo registró, no avisa', async () => {
        gateway.getQrStatus.mockResolvedValue(paid);
        confirmations.recordLatePayment.mockResolvedValue(null);

        await settler.settle(expired());

        expect(events.bookingConfirmed).not.toHaveBeenCalled();
        expect(events.latePaymentWithoutSlot).not.toHaveBeenCalled();
      });
    });
  });

  describe('close', () => {
    it('sin la reserva no hace nada', async () => {
      appointments.findById.mockResolvedValue(null);

      await settler.close('appt-1', NOW);

      expect(gateway.getQrStatus).not.toHaveBeenCalled();
    });

    it('con el hold todavía vigente no toca nada', async () => {
      appointments.findById.mockResolvedValue(
        appointment({ holdExpiresAt: new Date(NOW.getTime() + 60_000) }),
      );

      await settler.close('appt-1', NOW);

      expect(gateway.getQrStatus).not.toHaveBeenCalled();
      expect(appointments.markExpired).not.toHaveBeenCalled();
    });

    it('un hold vencido sin QR se vence sin preguntarle a BANECO', async () => {
      appointments.findById.mockResolvedValue(appointment({ qrId: null }));

      await settler.close('appt-1', NOW);

      expect(gateway.getQrStatus).not.toHaveBeenCalled();
      expect(appointments.markExpired).toHaveBeenCalledWith('appt-1');
    });

    it('pendiente: lo anula en BANECO y recién entonces lo cierra', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus.mockResolvedValue(pending);
      gateway.cancelQr.mockResolvedValue(undefined);

      await settler.close('appt-1', NOW);

      expect(gateway.cancelQr).toHaveBeenCalledWith('qr-1');
      expect(appointments.markExpired).toHaveBeenCalledWith('appt-1');
    });

    it('ya anulado en BANECO: lo cierra sin volver a anular', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus.mockResolvedValue(cancelled);

      await settler.close('appt-1', NOW);

      expect(gateway.cancelQr).not.toHaveBeenCalled();
      expect(appointments.markExpired).toHaveBeenCalledWith('appt-1');
    });

    it('pagado al vencer: registra el pago y no anula ni vence la reserva', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus.mockResolvedValue(paid);

      await settler.close('appt-1', NOW);

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledTimes(1);
      expect(gateway.cancelQr).not.toHaveBeenCalled();
      expect(appointments.markExpired).not.toHaveBeenCalled();
    });

    it('pagado justo antes de anular: BANECO no lo anula y el pago se registra', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce(paid);
      gateway.cancelQr.mockRejectedValue(new Error('QR pagado'));

      await settler.close('appt-1', NOW);

      expect(confirmations.confirmPaidBooking).toHaveBeenCalledTimes(1);
      expect(appointments.markExpired).not.toHaveBeenCalled();
    });

    it('si BANECO no anula y sigue pendiente, la reserva queda abierta para el próximo barrido', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus.mockResolvedValue(pending);
      gateway.cancelQr.mockRejectedValue(new Error('BANECO caído'));

      await expect(settler.close('appt-1', NOW)).resolves.toBeUndefined();

      expect(appointments.markExpired).not.toHaveBeenCalled();
    });

    it('si BANECO no anula pero el QR venció hace más de un día, la cierra', async () => {
      appointments.findById.mockResolvedValue(
        appointment({
          holdExpiresAt: new Date(NOW.getTime() - QR_PAYABLE_WINDOW_MS - 1),
        }),
      );
      gateway.getQrStatus.mockResolvedValue(pending);
      gateway.cancelQr.mockRejectedValue(new Error('QR vencido'));

      await settler.close('appt-1', NOW);

      expect(appointments.markExpired).toHaveBeenCalledWith('appt-1');
    });

    it('si BANECO no responde, no cierra nada ni lanza', async () => {
      appointments.findById.mockResolvedValue(appointment());
      gateway.getQrStatus.mockRejectedValue(new Error('timeout'));

      await expect(settler.close('appt-1', NOW)).resolves.toBeUndefined();

      expect(appointments.markExpired).not.toHaveBeenCalled();
    });

    it('una vencida con el QR sin revisar también se cierra con BANECO', async () => {
      appointments.findById.mockResolvedValue(
        appointment({ status: AppointmentStatus.EXPIRED }),
      );
      gateway.getQrStatus.mockResolvedValue(cancelled);

      await settler.close('appt-1', NOW);

      expect(appointments.markExpired).toHaveBeenCalledWith('appt-1');
    });

    it('una vencida que BANECO cobró registra el pago tardío', async () => {
      appointments.findById.mockResolvedValue(
        appointment({ status: AppointmentStatus.EXPIRED }),
      );
      gateway.getQrStatus.mockResolvedValue(paid);
      confirmations.recordLatePayment.mockResolvedValue(null);

      await settler.close('appt-1', NOW);

      expect(confirmations.recordLatePayment).toHaveBeenCalledTimes(1);
    });

    it('una vencida con el QR ya cerrado, o una confirmada, no se revisan', async () => {
      appointments.findById
        .mockResolvedValueOnce(
          appointment({ status: AppointmentStatus.EXPIRED, qrImage: null }),
        )
        .mockResolvedValueOnce(
          appointment({ status: AppointmentStatus.CONFIRMED }),
        )
        .mockResolvedValueOnce(appointment({ paidAt: PAID_AT }));

      await settler.close('appt-1', NOW);
      await settler.close('appt-1', NOW);
      await settler.close('appt-1', NOW);

      expect(gateway.getQrStatus).not.toHaveBeenCalled();
      expect(appointments.markExpired).not.toHaveBeenCalled();
    });
  });
});
