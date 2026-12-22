import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type {
  AppointmentNotice,
  INotificationRecipientsRepository,
  QrChargeNotice,
  QuoteNotice,
} from '../../domain/NotificationRecipientsRepository.js';

const CONFIRMED = 'confirmed';

const APPOINTMENT_SELECT = {
  id: true,
  appointment_datetime: true,
  created_at: true,
  doctor_id: true,
  payment_amount: true,
  guest_first_name: true,
  guest_last_name_paternal: true,
  users: { select: { display_name: true } },
  patients: {
    select: {
      user_id: true,
      first_name: true,
      last_name_paternal: true,
      deleted_at: true,
    },
  },
} satisfies Prisma.appointmentsSelect;

type AppointmentRow = Prisma.appointmentsGetPayload<{
  select: typeof APPOINTMENT_SELECT;
}>;

const fullName = (first?: string | null, last?: string | null) =>
  [first, last].filter(Boolean).join(' ') || null;

function toAppointmentNotice(row: AppointmentRow): AppointmentNotice {
  // Una ficha eliminada (CLI-184) ya no recibe avisos.
  const patient = row.patients?.deleted_at ? null : row.patients;
  return {
    id: row.id,
    start: row.appointment_datetime,
    createdAt: row.created_at,
    doctorUserId: row.doctor_id,
    doctorName: row.users.display_name,
    patientUserId: patient?.user_id ?? null,
    patientName:
      fullName(patient?.first_name, patient?.last_name_paternal) ??
      fullName(row.guest_first_name, row.guest_last_name_paternal),
    paymentAmount:
      row.payment_amount === null ? null : Number(row.payment_amount),
  };
}

@Injectable()
export class PrismaNotificationRecipientsRepository implements INotificationRecipientsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findAppointment(
    appointmentId: string,
  ): Promise<AppointmentNotice | null> {
    const row = await this.prisma.appointments.findUnique({
      where: { id: appointmentId },
      select: APPOINTMENT_SELECT,
    });
    return row ? toAppointmentNotice(row) : null;
  }

  async findConfirmedAppointments(
    from: Date,
    to: Date,
  ): Promise<AppointmentNotice[]> {
    const rows = await this.prisma.appointments.findMany({
      where: {
        status: CONFIRMED,
        appointment_datetime: { gte: from, lt: to },
      },
      select: APPOINTMENT_SELECT,
      orderBy: { appointment_datetime: 'asc' },
    });
    return rows.map(toAppointmentNotice);
  }

  async findQrCharge(chargeId: string): Promise<QrChargeNotice | null> {
    const row = await this.prisma.quote_qr_charges.findUnique({
      where: { id: chargeId },
      select: {
        id: true,
        amount: true,
        origin: true,
        quotes: {
          select: {
            patients: {
              select: {
                id: true,
                user_id: true,
                first_name: true,
                last_name_paternal: true,
                assigned_doctor_id: true,
              },
            },
          },
        },
      },
    });
    if (!row) return null;
    const patient = row.quotes.patients;
    return {
      id: row.id,
      amount: Number(row.amount),
      origin: row.origin === 'doctor' ? 'doctor' : 'patient',
      patientUserId: patient.user_id,
      patientName:
        fullName(patient.first_name, patient.last_name_paternal) ??
        'Un paciente',
      doctorUserId:
        patient.assigned_doctor_id ?? (await this.lastDoctorOf(patient.id)),
    };
  }

  async findQuote(quoteId: string): Promise<QuoteNotice | null> {
    const row = await this.prisma.quotes.findUnique({
      where: { id: quoteId },
      select: { id: true, patients: { select: { user_id: true } } },
    });
    return row ? { id: row.id, patientUserId: row.patients.user_id } : null;
  }

  async findAdminUserIds(): Promise<string[]> {
    const rows = await this.prisma.users.findMany({
      where: { role: 'admin', is_active: true },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }

  async findUserName(userId: string): Promise<string | null> {
    const row = await this.prisma.users.findUnique({
      where: { id: userId },
      select: { display_name: true },
    });
    return row?.display_name ?? null;
  }

  /** El doctor de la última cita del paciente (sin doctor asignado). */
  private async lastDoctorOf(patientId: string): Promise<string | null> {
    const last = await this.prisma.appointments.findFirst({
      where: { patient_id: patientId, status: { not: 'cancelled' } },
      orderBy: { appointment_datetime: 'desc' },
      select: { doctor_id: true },
    });
    return last?.doctor_id ?? null;
  }
}
