import type { AppointmentGuest } from '../../appointments/models/appointment.request';
import type { PatientWithUser } from './patient.model';
import { recordPhone } from './patient-name';

/** Lo que ya se sabe de alguien al que se le va a registrar la ficha. */
export interface PatientPrefill {
  readonly firstName: string;
  readonly lastNamePaternal: string;
  /** E.164, o vacío. */
  readonly phone: string;
  readonly emergencyContactPhone: string;
}

/** Solo los dígitos, sin el 591: hay teléfonos guardados con y sin indicativo. */
function localDigits(phone: string | null): string {
  return (phone ?? '').replace(/\D/g, '').replace(/^591(?=\d{8}$)/, '');
}

/** El paciente con ficha que ya usa ese teléfono. */
export function findPatientByPhone(
  patients: readonly PatientWithUser[],
  phone: string,
): PatientWithUser | null {
  const wanted = localDigits(phone);
  if (wanted === '') {
    return null;
  }
  return patients.find((p) => p.patient !== null && localDigits(recordPhone(p)) === wanted) ?? null;
}

/**
 * La ficha empieza con lo que se anotó al darle hora. Un teléfono es de una
 * sola persona: si ya es de otro paciente (una mamá que pidió hora para su
 * hijo), va como contacto de emergencia.
 */
export function prefillFromGuest(
  guest: AppointmentGuest,
  patients: readonly PatientWithUser[],
): PatientPrefill {
  const phone = guest.phone ?? '';
  const taken = findPatientByPhone(patients, phone) !== null;
  return {
    firstName: guest.firstName,
    lastNamePaternal: guest.lastNamePaternal,
    phone: taken ? '' : phone,
    emergencyContactPhone: taken ? phone : '',
  };
}
