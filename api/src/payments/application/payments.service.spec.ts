import {
  ConflictException,
  GoneException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PaymentsService } from './payments.service';
import { HoldExpiryScheduler } from './hold-expiry-scheduler.service';
import { QrChargeReconciler } from '../../finances/application/qr-charge-reconciler.service';
import { PaymentGateway } from '../domain/PaymentGateway';
import { BookingPaymentSettler } from './booking-payment-settler.service';
import { AppointmentRepository } from '../../appointments/domain/AppointmentRepository';
import {
  Appointment,
  AppointmentStatus,
} from '../../appointments/domain/Appointment';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import type { Treatment } from '../../treatments/domain/Treatment';

const mockGateway = {
  generateQr: jest.fn(),
  getQrStatus: jest.fn(),
};

const mockAppointmentRepo = {
  findActiveBetween: jest.fn(),
  findById: jest.fn(),
  findByQrId: jest.fn(),
  createHold: jest.fn(),
  updateGuestContact: jest.fn(),
  attachQr: jest.fn(),
};

const mockTreatmentRepo = {
  findActive: jest.fn(),
  findDefaultConsultation: jest.fn(),
};

const mockSettler = { settle: jest.fn() };

const mockHoldExpiryScheduler = {
  scheduleExpiry: jest.fn(),
};

// CLI-220: el webhook también concilia los QR de presupuestos.
const mockQrChargeReconciler = {
  reconcileByQrId: jest.fn().mockResolvedValue(false),
};

const CONSULTATION: Treatment = {
  id: 'treat-1',
  code: 'consulta_odontologica',
  name: 'Consulta inicial',
  description: null,
  basePrice: 50,
  estimatedMinutes: 30,
  applicationType: 'general',
  currency: 'BOB',
  categoryId: 'category-1',
  categoryCode: 'basicos',
  categoryName: 'Básicos',
  categoryColor: '#334155',
  displayOrder: 0,
  isActive: true,
  createdAt: new Date(),
  updatedAt: new Date(),
};

interface FakeAppointmentOptions {
  status?: string;
  holdExpiresAt?: Date | null;
  banecoQrId?: string | null;
  banecoQrImage?: string | null;
  paymentAmount?: number | null;
  guestFirstName?: string | null;
  guestLastNamePaternal?: string | null;
  guestPhone?: string | null;
  guestEmail?: string | null;
  treatmentId?: string | null;
}

function fakeAppointment(options: FakeAppointmentOptions = {}): Appointment {
  return new Appointment(
    'appt-1',
    null,
    options.treatmentId ?? null,
    new Date('2026-08-17T13:00:00.000Z'),
    30,
    options.status ?? AppointmentStatus.HELD,
    'public_web',
    options.guestFirstName ?? 'Juana',
    options.guestLastNamePaternal ?? 'Perez',
    null,
    options.guestPhone ?? '70011122',
    options.guestEmail ?? null,
    options.holdExpiresAt !== undefined
      ? options.holdExpiresAt
      : new Date(Date.now() + 15 * 60 * 1000),
    null,
    new Date(),
    options.banecoQrId ?? null,
    null,
    options.banecoQrImage ?? null,
    options.paymentAmount ?? null,
    null,
  );
}

describe('PaymentsService', () => {
  let service: PaymentsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PaymentGateway, useValue: mockGateway },
        { provide: AppointmentRepository, useValue: mockAppointmentRepo },
        { provide: TreatmentRepository, useValue: mockTreatmentRepo },
        { provide: HoldExpiryScheduler, useValue: mockHoldExpiryScheduler },
        { provide: BookingPaymentSettler, useValue: mockSettler },
        { provide: QrChargeReconciler, useValue: mockQrChargeReconciler },
      ],
    }).compile();
    service = module.get(PaymentsService);
  });

  describe('checkout', () => {
    it('throws NotFoundException when the appointment does not exist', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(null);

      await expect(service.checkout('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ConflictException when the appointment is not held', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({ status: AppointmentStatus.CONFIRMED }),
      );

      await expect(service.checkout('appt-1')).rejects.toThrow(
        ConflictException,
      );
    });

    it('throws GoneException when the hold already expired', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({ holdExpiresAt: new Date(Date.now() - 1000) }),
      );

      await expect(service.checkout('appt-1')).rejects.toThrow(GoneException);
    });

    it('sin el nombre o el teléfono del invitado no genera el QR: no habría a quién registrarle el pago', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({ guestPhone: '' }),
      );

      await expect(service.checkout('appt-1')).rejects.toThrow(
        ConflictException,
      );
      expect(mockGateway.generateQr).not.toHaveBeenCalled();
    });

    it('is idempotent: returns the stored QR without calling BANECO again', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({
          banecoQrId: 'qr-1',
          banecoQrImage: 'base64img',
          paymentAmount: 50,
        }),
      );

      const result = await service.checkout('appt-1');

      expect(result).toEqual(
        expect.objectContaining({
          qrId: 'qr-1',
          qrImageBase64: 'base64img',
          amount: 50,
        }),
      );
      expect(mockGateway.generateQr).not.toHaveBeenCalled();
      expect(mockHoldExpiryScheduler.scheduleExpiry).toHaveBeenCalledWith(
        'appt-1',
        expect.any(Date),
      );
    });

    it('throws ServiceUnavailableException when no default-consultation treatment is configured', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(fakeAppointment());
      mockTreatmentRepo.findDefaultConsultation.mockResolvedValue(null);

      await expect(service.checkout('appt-1')).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(mockGateway.generateQr).not.toHaveBeenCalled();
    });

    it('generates a QR and attaches it to the hold on the happy path', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(fakeAppointment());
      mockTreatmentRepo.findDefaultConsultation.mockResolvedValue(CONSULTATION);
      mockGateway.generateQr.mockResolvedValue({
        qrId: 'qr-new',
        qrImageBase64: 'img',
      });
      mockAppointmentRepo.attachQr.mockResolvedValue(
        fakeAppointment({
          banecoQrId: 'qr-new',
          banecoQrImage: 'img',
          paymentAmount: 50,
        }),
      );

      const result = await service.checkout('appt-1');

      expect(mockGateway.generateQr).toHaveBeenCalledWith(
        expect.objectContaining({ amount: 50 }),
      );
      expect(mockAppointmentRepo.attachQr).toHaveBeenCalledWith('appt-1', {
        qrId: 'qr-new',
        qrImage: 'img',
        amount: 50,
      });
      expect(result.qrId).toBe('qr-new');
      expect(mockHoldExpiryScheduler.scheduleExpiry).toHaveBeenCalledWith(
        'appt-1',
        expect.any(Date),
      );
    });

    it('throws GoneException when the hold expires between reading it and attaching the QR', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(fakeAppointment());
      mockTreatmentRepo.findDefaultConsultation.mockResolvedValue(CONSULTATION);
      mockGateway.generateQr.mockResolvedValue({
        qrId: 'qr-new',
        qrImageBase64: 'img',
      });
      mockAppointmentRepo.attachQr.mockResolvedValue(null);

      await expect(service.checkout('appt-1')).rejects.toThrow(GoneException);
      expect(mockHoldExpiryScheduler.scheduleExpiry).not.toHaveBeenCalled();
    });
  });

  describe('handleBanecoNotification (webhook)', () => {
    it('is a no-op when the qrId is unknown', async () => {
      mockAppointmentRepo.findByQrId.mockResolvedValue(null);

      await service.handleBanecoNotification('unknown-qr');

      expect(mockSettler.settle).not.toHaveBeenCalled();
      expect(mockQrChargeReconciler.reconcileByQrId).toHaveBeenCalledWith(
        'unknown-qr',
      );
    });

    // CLI-220
    it('si el qrId es de un QR de presupuesto, lo concilia y no busca reservas', async () => {
      mockAppointmentRepo.findByQrId.mockResolvedValue(null);
      mockQrChargeReconciler.reconcileByQrId.mockResolvedValueOnce(true);

      await service.handleBanecoNotification('quote-qr');

      expect(mockQrChargeReconciler.reconcileByQrId).toHaveBeenCalledWith(
        'quote-qr',
      );
      expect(mockSettler.settle).not.toHaveBeenCalled();
    });

    it('el QR de una reserva se le pasa al que registra el pago (que le pregunta a BANECO)', async () => {
      const appointment = fakeAppointment({ banecoQrId: 'qr-1' });
      mockAppointmentRepo.findByQrId.mockResolvedValue(appointment);

      await service.handleBanecoNotification('qr-1');

      expect(mockSettler.settle).toHaveBeenCalledWith(appointment);
    });
  });

  describe('getPublicStatus', () => {
    it('throws NotFoundException when the appointment does not exist', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(null);

      await expect(service.getPublicStatus('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('re-verifies against BANECO while still held with a QR, and reports paid after confirmation', async () => {
      mockAppointmentRepo.findById
        .mockResolvedValueOnce(fakeAppointment({ banecoQrId: 'qr-1' }))
        .mockResolvedValueOnce(
          fakeAppointment({
            status: AppointmentStatus.CONFIRMED,
            banecoQrId: 'qr-1',
          }),
        );

      const result = await service.getPublicStatus('appt-1');

      expect(mockSettler.settle).toHaveBeenCalledTimes(1);
      expect(result.paid).toBe(true);
      expect(result.status).toBe(AppointmentStatus.CONFIRMED);
    });

    it('también revisa una reserva ya vencida: el pago pudo llegar justo al límite', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({
          status: AppointmentStatus.EXPIRED,
          banecoQrId: 'qr-1',
          holdExpiresAt: new Date(Date.now() - 1000),
        }),
      );

      const result = await service.getPublicStatus('appt-1');

      expect(mockSettler.settle).toHaveBeenCalledTimes(1);
      expect(result.paid).toBe(false);
      expect(result.status).toBe(AppointmentStatus.EXPIRED);
    });

    it('does not call BANECO when the appointment has no QR yet', async () => {
      mockAppointmentRepo.findById.mockResolvedValue(
        fakeAppointment({ banecoQrId: null }),
      );

      const result = await service.getPublicStatus('appt-1');

      expect(mockSettler.settle).not.toHaveBeenCalled();
      expect(result.paid).toBe(false);
    });
  });
});
