import type { AdminDoctorDetail, AdminDoctorSummary } from '../models/admin-doctor.model';

/** Un doctor de ejemplo para los specs: registrado, visible en la web y habilitado. */
export function doctorSummary(extra: Partial<AdminDoctorSummary> = {}): AdminDoctorSummary {
  return {
    id: 'doctor-1',
    displayName: 'Dr. Juan Pérez',
    firstName: 'Juan',
    lastNamePaternal: 'Pérez',
    lastNameMaternal: null,
    registrationStatus: 'active',
    email: 'juan@example.com',
    phone: '+59170011122',
    specialty: 'Ortodoncia',
    photoUrl: null,
    displayOrder: 0,
    isBookable: true,
    isActive: true,
    color: '#2563eb',
    ...extra,
  };
}

export function doctorDetail(extra: Partial<AdminDoctorDetail> = {}): AdminDoctorDetail {
  return {
    ...doctorSummary(),
    bio: null,
    scheduleBlocks: [{ weekday: 1, start: '09:00', end: '12:00' }],
    ...extra,
  };
}
