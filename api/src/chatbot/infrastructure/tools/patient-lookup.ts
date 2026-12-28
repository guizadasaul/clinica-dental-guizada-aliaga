import type { PatientsService } from '../../../patients/application/patients.service.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import { addDays, clinicDate, normalizeText } from './clinic-time.js';

/**
 * Buscador de pacientes de las herramientas del doctor. El modelo nunca
 * maneja ids: pasa el nombre que dijo el doctor y el servidor decide a quién
 * se refiere. Si hay más de uno, devuelve candidatos con lo mínimo para
 * distinguirlos (edad y los últimos dígitos del documento).
 */
export interface PatientCandidate {
  patientId: string;
  name: string;
  phone: string | null;
  birthDate: Date | null;
  /** Solo los dígitos del documento, para buscar por su final. */
  documentDigits: string;
  /** Asignado al doctor que pregunta. */
  mine: boolean;
}

/** `assigned`: solo los pacientes asignados al doctor. `clinic`: cualquiera. */
export type PatientScope = 'clinic' | 'assigned';

export type PatientResolution =
  | { kind: 'one'; patient: PatientCandidate }
  | { kind: 'many'; candidates: PatientCandidate[] }
  | { kind: 'none' };

const MAX_CANDIDATES = 8;
const DOCUMENT_TAIL = 3;
const MIN_DOCUMENT_QUERY = 2;

/**
 * Con el número del perfil (sin verificar) el doctor solo alcanza a sus
 * pacientes asignados, como siempre; con sesión o número vinculado, a
 * cualquiera de la clínica, igual que en el panel.
 */
export function scopeFor(
  context: Pick<ToolContext, 'assurance'>,
): PatientScope {
  return assuranceAtLeast(context.assurance, 'linked') ? 'clinic' : 'assigned';
}

/** Los pacientes con ficha que el doctor puede buscar en ese alcance. */
export async function loadPatients(
  patientsService: PatientsService,
  doctorId: string,
  scope: PatientScope,
): Promise<PatientCandidate[]> {
  const rows = await patientsService.findAll(
    scope === 'assigned' ? doctorId : undefined,
  );
  return rows.flatMap(({ patient, phone }) =>
    patient
      ? [
          {
            patientId: patient.id,
            name: [
              patient.firstName,
              patient.lastNamePaternal,
              patient.lastNameMaternal,
            ]
              .filter(Boolean)
              .join(' '),
            phone,
            birthDate: patient.birthDate,
            documentDigits: (patient.dni ?? '').replaceAll(/\D/g, ''),
            mine: patient.assignedDoctorId === doctorId,
          },
        ]
      : [],
  );
}

function isDocumentToken(token: string): boolean {
  return /^\d+$/.test(token) && token.length >= MIN_DOCUMENT_QUERY;
}

/**
 * Pacientes cuyo nombre contiene todas las palabras buscadas, sin importar
 * tildes ni mayúsculas. Un número en la búsqueda es el final del documento
 * («Ana Rojas 482»): sirve para elegir entre dos personas con el mismo nombre.
 */
export function searchPatients(
  patients: PatientCandidate[],
  query: string,
): PatientCandidate[] {
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const words = tokens.filter((token) => !isDocumentToken(token));
  const tails = tokens.filter(isDocumentToken);
  if (tokens.length === 0) return [];
  return patients.filter((patient) => {
    const name = normalizeText(patient.name);
    return (
      words.every((word) => name.includes(word)) &&
      tails.every((tail) => patient.documentDigits.endsWith(tail))
    );
  });
}

/**
 * A quién se refiere el doctor. Si varios contienen las palabras pero uno
 * solo se llama exactamente así, es ese («Juan Pérez» frente a «Juan Pérez
 * Gómez»).
 */
export function resolvePatient(
  patients: PatientCandidate[],
  query: string,
): PatientResolution {
  const matches = searchPatients(patients, query);
  if (matches.length === 0) return { kind: 'none' };
  if (matches.length === 1) return { kind: 'one', patient: matches[0] };
  const wanted = normalizeText(query).replaceAll(/\s+/g, ' ');
  const exact = matches.filter((p) => normalizeText(p.name) === wanted);
  return exact.length === 1
    ? { kind: 'one', patient: exact[0] }
    : { kind: 'many', candidates: matches };
}

/** Años cumplidos a la fecha de hoy en la clínica; null sin fecha de nacimiento. */
export function ageOf(birthDate: Date | null, now: Date): number | null {
  if (!birthDate) return null;
  // La fecha de nacimiento es un día de calendario guardado a medianoche UTC.
  const born = birthDate.toISOString().slice(0, 10);
  const today = clinicDate(now);
  const years = Number(today.slice(0, 4)) - Number(born.slice(0, 4));
  const hadBirthday = today.slice(5) >= born.slice(5);
  const age = hadBirthday ? years : years - 1;
  return age >= 0 ? age : null;
}

/** Lo que se le muestra al modelo de un candidato: nunca el documento entero ni un id. */
export function candidateView(patient: PatientCandidate, now: Date) {
  const age = ageOf(patient.birthDate, now);
  return {
    name: patient.name,
    ...(age !== null && { age }),
    ...(patient.documentDigits.length >= DOCUMENT_TAIL && {
      documentEnding: patient.documentDigits.slice(-DOCUMENT_TAIL),
    }),
    assignedToThisDoctor: patient.mine,
  };
}

export function ambiguousPatients(candidates: PatientCandidate[], now: Date) {
  return {
    ambiguous: true,
    total: candidates.length,
    candidates: candidates
      .slice(0, MAX_CANDIDATES)
      .map((candidate) => candidateView(candidate, now)),
    note: 'Varios pacientes coinciden. Muestra los candidatos y pregunta cuál. Para elegir uno, llama otra vez con su nombre completo o agregando documentEnding (ej. "Ana Rojas 482").',
  };
}

export function patientNotFound(scope: PatientScope) {
  return {
    error: 'patient_not_found',
    note:
      scope === 'assigned'
        ? 'Ningún paciente asignado a este odontólogo coincide con ese nombre. Por este medio solo se buscan sus pacientes asignados.'
        : 'Ningún paciente con ficha coincide con ese nombre. Revisa cómo está escrito; si es nuevo, el doctor le da hora o hace su ficha desde la Agenda del panel.',
  };
}

/** YYYY-MM-DD de hoy en la clínica, sumando días. */
export function clinicToday(now: Date, plusDays = 0): string {
  return addDays(clinicDate(now), plusDays);
}
