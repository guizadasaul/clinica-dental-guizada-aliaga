import { Prisma } from '@prisma/client';
import { PrismaNotificationRecipientsRepository } from './prisma-notification-recipients.repository';
import type { PrismaService } from '../../../shared/prisma/prisma.service';

const START = new Date('2026-12-23T14:30:00Z');
const CREATED = new Date('2026-12-20T12:00:00Z');

function appointmentRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'appt-1',
    appointment_datetime: START,
    created_at: CREATED,
    doctor_id: 'doctor-1',
    payment_amount: new Prisma.Decimal(250),
    guest_first_name: null,
    guest_last_name_paternal: null,
    users: { display_name: 'Dra. Marylu Aliaga' },
    patients: {
      user_id: 'user-1',
      first_name: 'Juan',
      last_name_paternal: 'Pérez',
      deleted_at: null,
    },
    ...overrides,
  };
}

describe('PrismaNotificationRecipientsRepository', () => {
  const prismaMock = {
    appointments: {
      findUnique: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    quote_qr_charges: { findUnique: jest.fn() },
    quotes: { findUnique: jest.fn() },
    users: { findMany: jest.fn(), findUnique: jest.fn() },
  };
  const repo = new PrismaNotificationRecipientsRepository(
    prismaMock as unknown as PrismaService,
  );

  beforeEach(() => jest.clearAllMocks());

  describe('findAppointment', () => {
    it('arma el aviso con el doctor, el paciente y el monto', async () => {
      prismaMock.appointments.findUnique.mockResolvedValue(appointmentRow());

      await expect(repo.findAppointment('appt-1')).resolves.toEqual({
        id: 'appt-1',
        start: START,
        createdAt: CREATED,
        doctorUserId: 'doctor-1',
        doctorName: 'Dra. Marylu Aliaga',
        patientUserId: 'user-1',
        patientName: 'Juan Pérez',
        paymentAmount: 250,
      });
    });

    it('sin ficha usa el nombre del invitado y no tiene a quién avisar', async () => {
      prismaMock.appointments.findUnique.mockResolvedValue(
        appointmentRow({
          patients: null,
          payment_amount: null,
          guest_first_name: 'Rosa',
          guest_last_name_paternal: 'Vaca',
        }),
      );

      await expect(repo.findAppointment('appt-1')).resolves.toMatchObject({
        patientUserId: null,
        patientName: 'Rosa Vaca',
        paymentAmount: null,
      });
    });

    it('una ficha eliminada ya no recibe avisos', async () => {
      prismaMock.appointments.findUnique.mockResolvedValue(
        appointmentRow({
          patients: {
            user_id: 'user-1',
            first_name: 'Juan',
            last_name_paternal: 'Pérez',
            deleted_at: new Date(),
          },
        }),
      );

      await expect(repo.findAppointment('appt-1')).resolves.toMatchObject({
        patientUserId: null,
        patientName: null,
      });
    });

    it('null si no existe', async () => {
      prismaMock.appointments.findUnique.mockResolvedValue(null);

      await expect(repo.findAppointment('x')).resolves.toBeNull();
    });
  });

  it('findConfirmedAppointments: solo confirmadas en el rango, por hora', async () => {
    prismaMock.appointments.findMany.mockResolvedValue([appointmentRow()]);
    const from = new Date('2026-12-23T04:00:00Z');
    const to = new Date('2026-12-24T04:00:00Z');

    await expect(
      repo.findConfirmedAppointments(from, to),
    ).resolves.toHaveLength(1);
    expect(prismaMock.appointments.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'confirmed',
          appointment_datetime: { gte: from, lt: to },
        },
        orderBy: { appointment_datetime: 'asc' },
      }),
    );
  });

  describe('findQrCharge', () => {
    const chargeRow = (
      patient: Record<string, unknown>,
      origin = 'patient',
    ) => ({
      id: 'charge-1',
      amount: new Prisma.Decimal(350),
      origin,
      quotes: {
        patients: {
          id: 'patient-1',
          user_id: 'user-1',
          first_name: 'Juan',
          last_name_paternal: 'Pérez',
          assigned_doctor_id: 'doctor-1',
          ...patient,
        },
      },
    });

    it('usa el doctor asignado al paciente', async () => {
      prismaMock.quote_qr_charges.findUnique.mockResolvedValue(chargeRow({}));

      await expect(repo.findQrCharge('charge-1')).resolves.toEqual({
        id: 'charge-1',
        amount: 350,
        origin: 'patient',
        patientUserId: 'user-1',
        patientName: 'Juan Pérez',
        doctorUserId: 'doctor-1',
      });
      expect(prismaMock.appointments.findFirst).not.toHaveBeenCalled();
    });

    it('sin doctor asignado, el de su última cita no cancelada', async () => {
      prismaMock.quote_qr_charges.findUnique.mockResolvedValue(
        chargeRow({ assigned_doctor_id: null }, 'doctor'),
      );
      prismaMock.appointments.findFirst.mockResolvedValue({
        doctor_id: 'doctor-2',
      });

      await expect(repo.findQrCharge('charge-1')).resolves.toMatchObject({
        origin: 'doctor',
        doctorUserId: 'doctor-2',
      });
      expect(prismaMock.appointments.findFirst).toHaveBeenCalledWith({
        where: { patient_id: 'patient-1', status: { not: 'cancelled' } },
        orderBy: { appointment_datetime: 'desc' },
        select: { doctor_id: true },
      });
    });

    it('sin doctor ni citas: nadie del lado del doctor', async () => {
      prismaMock.quote_qr_charges.findUnique.mockResolvedValue(
        chargeRow({
          assigned_doctor_id: null,
          first_name: '',
          last_name_paternal: '',
        }),
      );
      prismaMock.appointments.findFirst.mockResolvedValue(null);

      await expect(repo.findQrCharge('charge-1')).resolves.toMatchObject({
        doctorUserId: null,
        patientName: 'Un paciente',
      });
    });

    it('null si no existe', async () => {
      prismaMock.quote_qr_charges.findUnique.mockResolvedValue(null);

      await expect(repo.findQrCharge('x')).resolves.toBeNull();
    });
  });

  it('findQuote: el usuario del paciente', async () => {
    prismaMock.quotes.findUnique
      .mockResolvedValueOnce({ id: 'quote-1', patients: { user_id: 'user-1' } })
      .mockResolvedValueOnce(null);

    await expect(repo.findQuote('quote-1')).resolves.toEqual({
      id: 'quote-1',
      patientUserId: 'user-1',
    });
    await expect(repo.findQuote('x')).resolves.toBeNull();
  });

  it('findAdminUserIds: administradores activos', async () => {
    prismaMock.users.findMany.mockResolvedValue([{ id: 'admin-1' }]);

    await expect(repo.findAdminUserIds()).resolves.toEqual(['admin-1']);
    expect(prismaMock.users.findMany).toHaveBeenCalledWith({
      where: { role: 'admin', is_active: true },
      select: { id: true },
    });
  });

  it('findUserName: el nombre público, o null', async () => {
    prismaMock.users.findUnique
      .mockResolvedValueOnce({ display_name: 'Dr. Ariel Guizada' })
      .mockResolvedValueOnce(null);

    await expect(repo.findUserName('doctor-1')).resolves.toBe(
      'Dr. Ariel Guizada',
    );
    await expect(repo.findUserName('x')).resolves.toBeNull();
  });
});
