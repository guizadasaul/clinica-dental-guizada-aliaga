import { SchedulerRegistry } from '@nestjs/schedule';
import {
  HoldExpiryScheduler,
  SWEEP_BATCH,
} from './hold-expiry-scheduler.service';
import {
  Appointment,
  AppointmentStatus,
} from '../../appointments/domain/Appointment';
import type { IAppointmentRepository } from '../../appointments/domain/AppointmentRepository';
import type { BookingPaymentSettler } from './booking-payment-settler.service';

function fakeAppointment(id: string, holdExpiresAt: Date | null): Appointment {
  return new Appointment(
    id,
    null,
    null,
    new Date('2026-08-17T09:00:00.000Z'),
    30,
    AppointmentStatus.HELD,
    'public_web',
    'Guest',
    'Name',
    null,
    '70011122',
    null,
    holdExpiresAt,
    null,
    new Date('2026-08-17T08:35:00.000Z'),
    'qr-1',
    null,
    'qr-image',
    50,
    null,
  );
}

const mockAppointmentRepo = {
  findHeldWithQr: jest.fn(),
  findUnsettledQrBookings: jest.fn(),
};

const mockSettler = { close: jest.fn() };

describe('HoldExpiryScheduler', () => {
  let schedulerRegistry: SchedulerRegistry;
  let service: HoldExpiryScheduler;

  beforeEach(() => {
    jest.resetAllMocks();
    mockSettler.close.mockResolvedValue(undefined);
    mockAppointmentRepo.findHeldWithQr.mockResolvedValue([]);
    mockAppointmentRepo.findUnsettledQrBookings.mockResolvedValue([]);
    jest.useFakeTimers();
    schedulerRegistry = new SchedulerRegistry();
    service = new HoldExpiryScheduler(
      mockAppointmentRepo as unknown as IAppointmentRepository,
      mockSettler as unknown as BookingPaymentSettler,
      schedulerRegistry,
    );
  });

  afterEach(() => {
    service.onApplicationShutdown();
    delete process.env.BOOKING_QR_SWEEP_INTERVAL_MS;
    jest.useRealTimers();
  });

  describe('scheduleExpiry', () => {
    it('cierra el QR exactamente cuando vence el hold, no antes', async () => {
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
      service.scheduleExpiry('appt-1', expiresAt);

      // Un segundo antes de vencer: todavía nada.
      await jest.advanceTimersByTimeAsync(10 * 60 * 1000 - 1000);
      expect(mockSettler.close).not.toHaveBeenCalled();

      // Exactamente al vencer, con la hora del vencimiento.
      await jest.advanceTimersByTimeAsync(1000);
      expect(mockSettler.close).toHaveBeenCalledWith('appt-1', expiresAt);
    });

    it('dispara al toque (sin espera) si el hold ya había vencido', async () => {
      service.scheduleExpiry('appt-1', new Date(Date.now() - 60 * 1000));
      await jest.advanceTimersByTimeAsync(0);

      expect(mockSettler.close).toHaveBeenCalledTimes(1);
      const [, now] = mockSettler.close.mock.calls[0] as [string, Date];
      expect(now.getTime()).toBe(Date.now());
    });

    it('reemplaza el timer anterior de la misma reserva en vez de lanzar', async () => {
      service.scheduleExpiry('appt-1', new Date(Date.now() + 1000));
      expect(() =>
        service.scheduleExpiry('appt-1', new Date(Date.now() + 5000)),
      ).not.toThrow();

      // El primer timer (1 s) no quedó vivo.
      await jest.advanceTimersByTimeAsync(1000);
      expect(mockSettler.close).not.toHaveBeenCalled();

      await jest.advanceTimersByTimeAsync(4000);
      expect(mockSettler.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('onApplicationBootstrap', () => {
    it('reprograma el cierre de cada hold con QR encontrado al arrancar', async () => {
      mockAppointmentRepo.findHeldWithQr.mockResolvedValue([
        fakeAppointment('appt-1', new Date(Date.now() + 2000)),
        fakeAppointment('appt-2', null),
      ]);

      await service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(2000);

      expect(mockSettler.close).toHaveBeenCalledTimes(1);
      expect(mockSettler.close).toHaveBeenCalledWith(
        'appt-1',
        expect.any(Date),
      );
    });

    it('barre cada 2 minutos las reservas con QR sin cerrar', async () => {
      mockAppointmentRepo.findUnsettledQrBookings.mockResolvedValue([
        fakeAppointment('appt-1', new Date(Date.now() - 60_000)),
      ]);

      await service.onApplicationBootstrap();
      await jest.advanceTimersByTimeAsync(2 * 60_000);

      expect(mockAppointmentRepo.findUnsettledQrBookings).toHaveBeenCalledWith(
        expect.any(Date),
        SWEEP_BATCH,
      );
      expect(mockSettler.close).toHaveBeenCalledWith(
        'appt-1',
        expect.any(Date),
      );
    });

    it('BOOKING_QR_SWEEP_INTERVAL_MS=0 apaga el barrido', async () => {
      process.env.BOOKING_QR_SWEEP_INTERVAL_MS = '0';

      await service.onApplicationBootstrap();

      expect(schedulerRegistry.doesExist('interval', 'booking-qr-sweep')).toBe(
        false,
      );
    });

    it('al apagarse la app quita el barrido', async () => {
      await service.onApplicationBootstrap();
      expect(schedulerRegistry.doesExist('interval', 'booking-qr-sweep')).toBe(
        true,
      );

      service.onApplicationShutdown();

      expect(schedulerRegistry.doesExist('interval', 'booking-qr-sweep')).toBe(
        false,
      );
    });
  });

  describe('sweep', () => {
    const now = new Date('2026-12-23T15:00:00.000Z');

    it('cierra cada reserva encontrada, con la misma hora', async () => {
      mockAppointmentRepo.findUnsettledQrBookings.mockResolvedValue([
        fakeAppointment('appt-1', null),
        fakeAppointment('appt-2', null),
      ]);

      await service.sweep(now);

      expect(mockSettler.close).toHaveBeenNthCalledWith(1, 'appt-1', now);
      expect(mockSettler.close).toHaveBeenNthCalledWith(2, 'appt-2', now);
    });

    it('nunca corre dos barridos a la vez', async () => {
      let release!: () => void;
      mockAppointmentRepo.findUnsettledQrBookings.mockReturnValue(
        new Promise((resolve) => {
          release = () => resolve([fakeAppointment('appt-1', null)]);
        }),
      );

      const first = service.sweep(now);
      await service.sweep(now);
      release();
      await first;

      expect(mockAppointmentRepo.findUnsettledQrBookings).toHaveBeenCalledTimes(
        1,
      );
    });

    it('un error al buscar no lanza y el próximo barrido vuelve a correr', async () => {
      mockAppointmentRepo.findUnsettledQrBookings
        .mockRejectedValueOnce(new Error('sin base'))
        .mockResolvedValueOnce([fakeAppointment('appt-1', null)]);

      await expect(service.sweep(now)).resolves.toBeUndefined();
      await service.sweep(now);

      expect(mockSettler.close).toHaveBeenCalledWith('appt-1', now);
    });
  });
});
