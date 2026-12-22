import type { Patient, PatientWithUser } from './patient.model';

/** "Ana Pérez Rojas": nombre y apellidos de la ficha. */
export function patientFullName(p: Pick<Patient, 'firstName' | 'lastNamePaternal' | 'lastNameMaternal'>): string {
  return [p.firstName, p.lastNamePaternal, p.lastNameMaternal].filter(Boolean).join(' ');
}

/** El nombre de una fila de la lista: el de la ficha o, sin ficha, el de la cuenta. */
export function recordName(record: PatientWithUser): string {
  return record.patient ? patientFullName(record.patient) : (record.displayName ?? 'Sin nombre');
}

/** El teléfono que se usa para llamar o escribir: el de la ficha o el de la cuenta. */
export function recordPhone(record: PatientWithUser): string | null {
  return record.patient?.phone ?? record.phone ?? null;
}
