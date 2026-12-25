import { User } from '../../../auth/domain/User';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { AppointmentWithPatient } from '../../../appointments/domain/AppointmentWithPatient';
import type { PatientWithUser } from '../../../patients/domain/PatientWithUser';
import type { Quote } from '../../../quotes/domain/Quote';
import type { QuoteItem } from '../../../quotes/domain/QuoteItem';
import type { PricedTreatment } from '../../../treatments/application/PricedTreatment';
import type { TreatmentApplicationType } from '../../../treatments/domain/TreatmentApplicationType';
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
  overrides: Partial<
    Pick<User, 'id' | 'role' | 'isActive' | 'chatAdminAccess'>
  > = {},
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
    false,
    null,
    true,
    overrides.chatAdminAccess ?? false,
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

export interface QuoteLineData {
  /** Id de la fila suelta, o del grupo si `group` es true. */
  key: string;
  treatment: string;
  treatmentId?: string;
  teeth?: number[];
  /** Varias piezas con un solo precio (multiple_teeth). */
  group?: boolean;
  total: number;
  paid?: number;
  quantity?: number;
  performedAt?: Date | null;
  /** Tipo de cambio con que se presupuestó un tratamiento en dólares. */
  exchangeRate?: number | null;
}

export interface QuoteData {
  id: string;
  patientId?: string;
  createdAt?: Date;
  sharedAt?: Date | null;
  lines: QuoteLineData[];
}

function itemsOf(quoteId: string, data: QuoteLineData): QuoteItem[] {
  const performedAt = data.performedAt ?? null;
  const shared = {
    quoteId,
    treatmentId: data.treatmentId ?? `t-${data.key}`,
    treatmentName: data.treatment,
    subtotal: data.total,
    currency: data.exchangeRate ? 'USD' : 'BOB',
    exchangeRate: data.exchangeRate ?? null,
    procedureId: performedAt ? `proc-${data.key}` : null,
    performedAt,
  };
  if (data.group) {
    return (data.teeth ?? []).map((toothNumber) => ({
      ...shared,
      id: `${data.key}-${toothNumber}`,
      toothNumber,
      applicationGroupId: data.key,
      unitPrice: data.total,
      quantity: 1,
    }));
  }
  const quantity = data.quantity ?? 1;
  return [
    {
      ...shared,
      id: data.key,
      toothNumber: data.teeth?.[0] ?? null,
      applicationGroupId: null,
      unitPrice: data.total / quantity,
      quantity,
    },
  ];
}

function statusOf(total: number, paid: number): string {
  if (total > 0 && paid >= total) return 'paid';
  return paid > 0 ? 'partially_paid' : 'pending';
}

/** Un presupuesto con sus filas y sus líneas coherentes entre sí, como lo arma QuoteMapper. */
export function quoteFixture(data: QuoteData): Quote {
  const totalAmount = data.lines.reduce((sum, l) => sum + l.total, 0);
  const totalPaid = data.lines.reduce((sum, l) => sum + (l.paid ?? 0), 0);
  const createdAt = data.createdAt ?? new Date('2026-12-01T14:00:00Z');
  return {
    id: data.id,
    patientId: data.patientId ?? 'p-ana',
    totalAmount,
    totalPaid,
    balance: totalAmount - totalPaid,
    status: statusOf(totalAmount, totalPaid),
    notes: null,
    createdAt,
    updatedAt: createdAt,
    sharedAt: data.sharedAt === undefined ? createdAt : data.sharedAt,
    items: data.lines.flatMap((l) => itemsOf(data.id, l)),
    payments: [],
    lines: data.lines.map((l) => ({
      key: l.key,
      treatmentName: l.treatment,
      toothNumbers: l.teeth ?? [],
      total: l.total,
      paid: l.paid ?? 0,
      pending: l.total - (l.paid ?? 0),
      performedAt: l.performedAt ?? null,
    })),
  };
}

export interface CatalogTreatmentData {
  id: string;
  name: string;
  applicationType?: TreatmentApplicationType;
  basePrice?: number;
  currency?: string;
}

/** Un tratamiento del catálogo activo con lo que leen las propuestas. */
export function catalogTreatment(data: CatalogTreatmentData): PricedTreatment {
  return {
    id: data.id,
    name: data.name,
    applicationType: data.applicationType ?? 'general',
    basePrice: data.basePrice ?? 100,
    currency: data.currency ?? 'BOB',
    estimatedMinutes: 30,
    basePriceBob: null,
  } as PricedTreatment;
}
