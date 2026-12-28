import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { findActiveByPhone } from '../../../auth/infrastructure/persistence/phone-writes.js';
import {
  Appointment,
  AppointmentSource,
  AppointmentStatus,
} from '../../domain/Appointment.js';
import {
  AgendaFilters,
  AttachQrData,
  type AttendanceStatus,
  CreateByDoctorData,
  CreateHoldData,
  GuestContactData,
  GuestEmailBelongsToAccountError,
  GuestPhoneBelongsToAccountError,
  GuestPhoneConflictError,
  IAppointmentRepository,
  PatientAppointmentFilters,
  PatientNotFoundError,
  RescheduleData,
  SlotUnavailableError,
} from '../../domain/AppointmentRepository.js';
import type { AppointmentWithPatient } from '../../domain/AppointmentWithPatient.js';
import type { PatientAppointment } from '../../domain/PatientAppointment.js';
import { AppointmentMapper } from './appointment.mapper.js';

// Lo que la agenda necesita de cada cita — compartido por findForAgenda y
// createByDoctor, que devuelve la cita nueva con el mismo shape.
const AGENDA_INCLUDE = {
  patients: { include: { users: true } },
  // El doctor del turno (CLI-110): nombre y color para la agenda común.
  users: { include: { doctor_profiles: true } },
  treatments: true,
  // Quién canceló (CLI-103): el detalle de una cita cancelada lo muestra.
  cancelled_by_user: { select: { display_name: true } },
} satisfies Prisma.appointmentsInclude;

/**
 * Estados en los que una cita sin ficha se puede unir a un paciente. Una
 * reserva web sin pagar (`held`) no: su ficha se crea al confirmarse el pago.
 */
const LINKABLE: string[] = [
  AppointmentStatus.CONFIRMED,
  AppointmentStatus.ATTENDED,
  AppointmentStatus.NO_SHOW,
];

@Injectable()
export class PrismaAppointmentsRepository implements IAppointmentRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findForAgenda(
    filters: AgendaFilters,
  ): Promise<AppointmentWithPatient[]> {
    const dateFilter =
      filters.from || filters.to
        ? {
            appointment_datetime: {
              ...(filters.from && { gte: filters.from }),
              ...(filters.to && { lt: filters.to }),
            },
          }
        : {};
    const records = await this.prisma.appointments.findMany({
      where: {
        ...(filters.doctorId && { doctor_id: filters.doctorId }),
        ...(filters.status && { status: filters.status }),
        ...dateFilter,
      },
      include: AGENDA_INCLUDE,
      orderBy: { appointment_datetime: 'asc' },
    });
    return records.map((record) =>
      AppointmentMapper.toDomainWithPatient(record),
    );
  }

  async findForPatient(
    patientId: string,
    filters: PatientAppointmentFilters,
  ): Promise<PatientAppointment[]> {
    const records = await this.prisma.appointments.findMany({
      where: {
        patient_id: patientId,
        // CLI-208: `attended` también es una visita; `no_show` no, salvo
        // que se pida para el registro de visitas (CLI-209).
        status: {
          in: [
            AppointmentStatus.CONFIRMED,
            AppointmentStatus.ATTENDED,
            ...(filters.includeNoShow ? [AppointmentStatus.NO_SHOW] : []),
          ],
        },
        ...((filters.from || filters.to) && {
          appointment_datetime: {
            ...(filters.from && { gte: filters.from }),
            ...(filters.to && { lt: filters.to }),
          },
        }),
      },
      include: { users: true, treatments: true },
      orderBy: { appointment_datetime: filters.order },
      take: filters.limit,
    });
    return records.map((record) =>
      AppointmentMapper.toPatientAppointment(record),
    );
  }

  async findActiveBetween(
    from: Date,
    to: Date,
    now: Date,
    doctorId: string,
  ): Promise<Appointment[]> {
    const records = await this.prisma.appointments.findMany({
      where: {
        doctor_id: doctorId,
        appointment_datetime: { gte: from, lt: to },
        OR: [
          { status: AppointmentStatus.CONFIRMED },
          { status: AppointmentStatus.HELD, hold_expires_at: { gt: now } },
          // Vencido pero con QR: sigue ocupando el horario hasta que BANECO
          // confirme que ya no se puede pagar (createHold tampoco lo libera).
          { status: AppointmentStatus.HELD, baneco_qr_id: { not: null } },
        ],
      },
      orderBy: { appointment_datetime: 'asc' },
    });
    return records.map((record) => AppointmentMapper.toDomain(record));
  }

  async findById(id: string): Promise<Appointment | null> {
    const record = await this.prisma.appointments.findUnique({ where: { id } });
    return record ? AppointmentMapper.toDomain(record) : null;
  }

  async findByQrId(qrId: string): Promise<Appointment | null> {
    const record = await this.prisma.appointments.findUnique({
      where: { baneco_qr_id: qrId },
    });
    return record ? AppointmentMapper.toDomain(record) : null;
  }

  async createHold(data: CreateHoldData): Promise<Appointment> {
    try {
      const record = await this.prisma.transaction(async (tx) => {
        // Libera holds vencidos de ese slot puntual, para ESE doctor — el
        // UPDATE toma row-lock y serializa requests concurrentes sobre el
        // mismo horario. Desde CLI-56 el mismo horario ya no es exclusivo de
        // la clínica entera, así que filtra por doctor_id: un hold vencido
        // del doctor B a esa hora no debe tocarse al reservar con el doctor A.
        // Solo los que no llegaron a generar QR: uno con QR se libera cuando
        // BANECO confirma que ya no se puede pagar (BookingPaymentSettler);
        // liberarlo acá perdería un pago que llegue tarde.
        await tx.appointments.updateMany({
          where: {
            doctor_id: data.doctorId,
            appointment_datetime: data.slot,
            status: AppointmentStatus.HELD,
            hold_expires_at: { lt: new Date() },
            baneco_qr_id: null,
          },
          data: { status: AppointmentStatus.EXPIRED },
        });
        return tx.appointments.create({
          data: {
            doctor_id: data.doctorId,
            appointment_datetime: data.slot,
            duration_minutes: data.durationMinutes,
            status: AppointmentStatus.HELD,
            source: data.source,
            treatment_id: data.treatmentId,
            hold_expires_at: data.holdExpiresAt,
          },
        });
      });
      return AppointmentMapper.toDomain(record);
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new SlotUnavailableError();
      }
      throw error;
    }
  }

  async createByDoctor(
    data: CreateByDoctorData,
  ): Promise<AppointmentWithPatient> {
    if (data.patientId) {
      await this.assertPatientExists(data.patientId);
    }
    try {
      const record = await this.prisma.appointments.create({
        data: {
          doctor_id: data.doctorId,
          patient_id: data.patientId,
          guest_first_name: data.guest?.firstName,
          guest_last_name_paternal: data.guest?.lastNamePaternal,
          guest_phone: data.guest?.phone,
          treatment_id: data.treatmentId,
          appointment_datetime: data.appointmentDatetime,
          duration_minutes: data.durationMinutes,
          status: AppointmentStatus.CONFIRMED,
          source: AppointmentSource.DOCTOR,
          notes: data.notes,
        },
        include: AGENDA_INCLUDE,
      });
      return AppointmentMapper.toDomainWithPatient(record);
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new SlotUnavailableError();
      }
      throw error;
    }
  }

  async findForDoctor(
    id: string,
    doctorId: string,
  ): Promise<AppointmentWithPatient | null> {
    const record = await this.prisma.appointments.findFirst({
      where: { id, doctor_id: doctorId },
      include: AGENDA_INCLUDE,
    });
    return record ? AppointmentMapper.toDomainWithPatient(record) : null;
  }

  private async assertPatientExists(patientId: string): Promise<void> {
    // Una ficha eliminada (CLI-184) es como si no existiera.
    const patient = await this.prisma.patients.findUnique({
      where: { id: patientId, deleted_at: null },
      select: { id: true },
    });
    if (!patient) {
      throw new PatientNotFoundError();
    }
  }

  async linkPatient(
    id: string,
    doctorId: string,
    patientId: string,
  ): Promise<AppointmentWithPatient | null> {
    await this.assertPatientExists(patientId);
    // Los datos del invitado quedan en la cita, como en una reserva web: son
    // los que dio al pedir la hora. Lo que se muestra pasa a salir de la ficha.
    const { count } = await this.prisma.appointments.updateMany({
      where: {
        id,
        doctor_id: doctorId,
        patient_id: null,
        status: { in: LINKABLE },
      },
      data: { patient_id: patientId },
    });
    return count === 0 ? null : this.findForDoctor(id, doctorId);
  }

  async reschedule(
    id: string,
    doctorId: string,
    data: RescheduleData,
  ): Promise<AppointmentWithPatient | null> {
    try {
      const { count } = await this.prisma.appointments.updateMany({
        where: { id, doctor_id: doctorId, status: AppointmentStatus.CONFIRMED },
        data: {
          appointment_datetime: data.appointmentDatetime,
          duration_minutes: data.durationMinutes,
          ...(data.notes !== undefined && { notes: data.notes }),
        },
      });
      return count === 0 ? null : this.findForDoctor(id, doctorId);
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new SlotUnavailableError();
      }
      throw error;
    }
  }

  async cancel(
    id: string,
    doctorId: string,
    cancelledBy: string,
    reason: string | null,
  ): Promise<AppointmentWithPatient | null> {
    // El motivo va a su propia columna (CLI-103): las notas del turno quedan
    // como estaban. El WHERE con status hace la transición idempotente.
    const result = await this.prisma.appointments.updateMany({
      where: { id, doctor_id: doctorId, status: AppointmentStatus.CONFIRMED },
      data: {
        status: AppointmentStatus.CANCELLED,
        cancelled_at: new Date(),
        cancelled_by: cancelledBy,
        cancel_reason: reason,
      },
    });
    return result.count === 0 ? null : this.findForDoctor(id, doctorId);
  }

  async setAttendance(
    id: string,
    doctorId: string,
    from: AttendanceStatus,
    to: AttendanceStatus,
  ): Promise<AppointmentWithPatient | null> {
    try {
      const result = await this.prisma.appointments.updateMany({
        where: { id, doctor_id: doctorId, status: from },
        data: { status: to },
      });
      return result.count === 0 ? null : this.findForDoctor(id, doctorId);
    } catch (error: unknown) {
      // Deshacer vuelve a `confirmed`: si en el medio se agendó otra cita
      // activa a esa misma hora, el índice único lo rechaza.
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new SlotUnavailableError();
      }
      throw error;
    }
  }

  async updateGuestContact(
    id: string,
    data: GuestContactData,
    now: Date,
  ): Promise<Appointment | null> {
    // Cortar ANTES del pago: si el email/teléfono ya es una cuenta (users)
    // existente, dejar que el guest pague igual solo termina en la cita
    // atada a la cuenta de otra persona (o, sin el fix de confirmación, en
    // un hold trabado para siempre — ver prisma-booking-confirmation).
    if (data.email) {
      // Solo cuentas activas: un paciente eliminado (CLI-184) no bloquea la reserva.
      const emailOwner = await this.prisma.users.findFirst({
        where: { email: data.email, is_active: true },
      });
      if (emailOwner) {
        throw new GuestEmailBelongsToAccountError();
      }
    }
    if ((await findActiveByPhone(this.prisma, data.phone)).length > 0) {
      throw new GuestPhoneBelongsToAccountError();
    }

    let count: number;
    try {
      ({ count } = await this.prisma.appointments.updateMany({
        where: {
          id,
          status: AppointmentStatus.HELD,
          hold_expires_at: { gt: now },
        },
        data: {
          guest_first_name: data.firstName,
          guest_last_name_paternal: data.lastNamePaternal,
          guest_last_name_maternal: data.lastNameMaternal,
          guest_phone: data.phone,
          guest_email: data.email,
        },
      }));
    } catch (error: unknown) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new GuestPhoneConflictError();
      }
      throw error;
    }
    if (count === 0) {
      return null;
    }
    const record = await this.prisma.appointments.findUnique({ where: { id } });
    return record ? AppointmentMapper.toDomain(record) : null;
  }

  async attachQr(id: string, data: AttachQrData): Promise<Appointment | null> {
    const { count } = await this.prisma.appointments.updateMany({
      where: { id, status: AppointmentStatus.HELD },
      data: {
        baneco_qr_id: data.qrId,
        baneco_qr_image: data.qrImage,
        payment_amount: data.amount,
      },
    });
    if (count === 0) {
      return null;
    }
    const record = await this.prisma.appointments.findUnique({ where: { id } });
    return record ? AppointmentMapper.toDomain(record) : null;
  }

  async appendNote(id: string, note: string): Promise<void> {
    await this.prisma.appointments.update({
      where: { id },
      data: { notes: note },
    });
  }

  async findHeldWithQr(): Promise<Appointment[]> {
    const records = await this.prisma.appointments.findMany({
      where: {
        status: AppointmentStatus.HELD,
        baneco_qr_id: { not: null },
      },
    });
    return records.map((record) => AppointmentMapper.toDomain(record));
  }

  async findUnsettledQrBookings(
    now: Date,
    limit: number,
  ): Promise<Appointment[]> {
    const records = await this.prisma.appointments.findMany({
      where: {
        baneco_qr_id: { not: null },
        paid_at: null,
        OR: [
          { status: AppointmentStatus.HELD, hold_expires_at: { lt: now } },
          {
            status: AppointmentStatus.EXPIRED,
            baneco_qr_image: { not: null },
          },
        ],
      },
      orderBy: { hold_expires_at: 'desc' },
      take: limit,
    });
    return records.map((record) => AppointmentMapper.toDomain(record));
  }

  async markExpired(id: string): Promise<void> {
    await this.prisma.appointments.updateMany({
      where: {
        id,
        status: { in: [AppointmentStatus.HELD, AppointmentStatus.EXPIRED] },
        paid_at: null,
      },
      data: { status: AppointmentStatus.EXPIRED, baneco_qr_image: null },
    });
  }
}
