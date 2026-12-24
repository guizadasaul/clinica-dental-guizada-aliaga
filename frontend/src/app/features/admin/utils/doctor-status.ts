import type { AdminDoctorSummary } from '../models/admin-doctor.model';

export type DoctorStatus = 'active' | 'hidden' | 'pending' | 'inactive';

/** Lo que el administrador ve en la lista y en la ficha. */
export const DOCTOR_STATUS_LABEL: Readonly<Record<DoctorStatus, string>> = {
  active: 'Activo',
  hidden: 'Oculto en la web',
  pending: 'Pendiente de registro',
  inactive: 'Dado de baja',
};

/** La baja pesa más que el registro, y el registro más que la reserva web. */
export function doctorStatus(
  doctor: Pick<AdminDoctorSummary, 'isActive' | 'registrationStatus' | 'isBookable'>,
): DoctorStatus {
  if (!doctor.isActive) {
    return 'inactive';
  }
  if (doctor.registrationStatus === 'pending') {
    return 'pending';
  }
  return doctor.isBookable ? 'active' : 'hidden';
}

/** "Dra. Ana Pérez (dado de baja)": en un selector, el estado va junto al nombre. */
export function doctorOptionLabel(doctor: AdminDoctorSummary): string {
  const name = doctor.displayName ?? 'Sin nombre';
  const status = doctorStatus(doctor);
  return status === 'pending' || status === 'inactive'
    ? `${name} (${DOCTOR_STATUS_LABEL[status].toLowerCase()})`
    : name;
}
