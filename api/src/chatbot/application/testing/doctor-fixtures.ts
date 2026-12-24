import { User } from '../../../auth/domain/User';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser';
import type { UserActor } from '../../domain/ChatActor';

/** Datos de prueba de las herramientas del doctor: él, sus pacientes y su agenda. */
export const DOCTOR_ID = 'doctor-1';
export const OTHER_DOCTOR_ID = 'doctor-2';

export const doctorActor: UserActor = {
  kind: 'user',
  userId: DOCTOR_ID,
  role: UserRole.ODONTOLOGIST,
  patientId: null,
};

/** El usuario de la sesión que confirma una propuesta (lo pone RolesGuard). */
export function appUser(
  overrides: Partial<Pick<User, 'id' | 'role' | 'isActive'>> = {},
): User {
  const at = new Date('2026-01-01T12:00:00Z');
  return new User(
    overrides.id ?? DOCTOR_ID,
    'auth-1',
    'doctor@example.com',
    overrides.role ?? UserRole.ODONTOLOGIST,
    'Dra. Lucía',
    null,
    null,
    overrides.isActive ?? true,
    at,
    at,
  );
}

export interface PatientRowData {
  id: string;
  firstName: string;
  lastNamePaternal: string;
  lastNameMaternal?: string | null;
  phone?: string | null;
  birthDate?: Date | null;
  dni?: string | null;
  assignedDoctorId?: string | null;
}

/** Una fila de PatientsService.findAll con lo que leen las herramientas. */
export function patientRow(data: PatientRowData): PatientWithUser {
  return {
    phone: data.phone ?? null,
    patient: {
      id: data.id,
      firstName: data.firstName,
      lastNamePaternal: data.lastNamePaternal,
      lastNameMaternal: data.lastNameMaternal ?? null,
      birthDate: data.birthDate ?? null,
      dni: data.dni ?? null,
      assignedDoctorId: data.assignedDoctorId ?? DOCTOR_ID,
    },
  } as PatientWithUser;
}

/** Un usuario sin ficha de paciente todavía: las herramientas lo saltean. */
export const ROW_WITHOUT_RECORD = {
  phone: null,
  patient: null,
} as PatientWithUser;

export interface AgendaAppointmentData {
  id?: string;
  at: Date;
  status?: string;
  patientId?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  guestFirstName?: string | null;
  guestLastName?: string | null;
  doctorId?: string;
  doctorName?: string | null;
  durationMinutes?: number;
  source?: string;
  treatmentName?: string | null;
}

/** Una cita de la agenda. Sin `patientId`, es una reserva web de un invitado. */
export function agendaAppointment(
  data: AgendaAppointmentData,
): AppointmentWithPatient {
  const hasRecord = data.patientId !== null;
  return new AppointmentWithPatient(
    data.id ?? 'appointment-1',
    data.at,
    data.status ?? 'confirmed',
    hasRecord ? (data.patientId ?? 'p-ana') : null,
    hasRecord ? (data.firstName ?? 'Ana') : null,
    hasRecord ? (data.lastName ?? 'Rojas') : null,
    data.phone ?? null,
    null,
    data.guestFirstName ?? null,
    data.guestLastName ?? null,
    null,
    data.doctorId ?? DOCTOR_ID,
    data.doctorName ?? 'Dra. Lucía',
    null,
    data.durationMinutes ?? 30,
    data.source ?? 'doctor',
    null,
    data.treatmentName ?? null,
    null,
    null,
  );
}
