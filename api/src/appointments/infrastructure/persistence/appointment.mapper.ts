import type {
  appointments,
  doctor_profiles,
  patients,
  treatments,
  users,
} from '@prisma/client';
import { Appointment } from '../../domain/Appointment.js';
import { AppointmentWithPatient } from '../../domain/AppointmentWithPatient.js';
import type { PatientAppointment } from '../../domain/PatientAppointment.js';
import { toE164 } from '../../../shared/phone.util.js';

export class AppointmentMapper {
  static toDomain(record: appointments): Appointment {
    return new Appointment(
      record.id,
      record.patient_id,
      record.treatment_id,
      record.appointment_datetime,
      record.duration_minutes,
      record.status,
      record.source,
      record.guest_first_name,
      record.guest_last_name_paternal,
      record.guest_last_name_maternal,
      record.guest_phone,
      record.guest_email,
      record.hold_expires_at,
      record.notes,
      record.created_at,
      record.baneco_qr_id,
      record.baneco_transaction_id,
      record.baneco_qr_image,
      record.payment_amount !== null ? Number(record.payment_amount) : null,
      record.paid_at,
    );
  }

  static toDomainWithPatient(
    record: appointments & {
      patients: (patients & { users: users }) | null;
      users: users & { doctor_profiles: doctor_profiles | null };
      treatments: treatments | null;
      cancelled_by_user?: { display_name: string | null } | null;
    },
  ): AppointmentWithPatient {
    return new AppointmentWithPatient(
      record.id,
      record.appointment_datetime,
      record.status,
      record.patient_id,
      record.patients?.first_name ?? null,
      record.patients?.last_name_paternal ?? null,
      record.patients?.users?.phone ?? null,
      record.patients?.users?.email ?? null,
      record.guest_first_name,
      record.guest_last_name_paternal,
      record.guest_phone,
      record.doctor_id,
      record.users.display_name,
      record.users.doctor_profiles?.color ?? null,
      record.duration_minutes,
      record.source,
      record.treatment_id,
      record.treatments?.name ?? null,
      record.notes,
      record.cancelled_at,
      record.cancel_reason,
      record.cancelled_by_user?.display_name ?? null,
    );
  }

  static toPatientAppointment(
    record: appointments & { users: users; treatments: treatments | null },
  ): PatientAppointment {
    return {
      id: record.id,
      appointmentDatetime: record.appointment_datetime,
      durationMinutes: record.duration_minutes,
      doctorName: record.users.display_name,
      doctorWhatsapp:
        record.users.is_active && record.users.phone
          ? toE164(record.users.phone)
          : null,
      treatmentName: record.treatments?.name ?? null,
      status: record.status,
    };
  }
}
