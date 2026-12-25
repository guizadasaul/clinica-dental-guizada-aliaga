import type { Diagnosis } from '../../../diagnoses/domain/Diagnosis';
import type { DiagnosisCategory } from '../../../diagnoses/domain/DiagnosisCategory';
import type {
  DiagnosisModifier,
  DiagnosisScope,
} from '../../../diagnoses/domain/DiagnosisScope';
import type { MedicalCondition } from '../../../medical-conditions/domain/MedicalCondition';
import type { DentalExam } from '../../../patients/domain/DentalExam';
import type { DentalExamFinding } from '../../../patients/domain/DentalExamFinding';
import type { MedicalHistory } from '../../../patients/domain/MedicalHistory';
import { Patient } from '../../../patients/domain/Patient';
import { PatientWithUser } from '../../../patients/domain/PatientWithUser';

/** Datos de prueba de la historia clínica: catálogos, antecedentes, diagnóstico y ficha. */
function diagnosis(
  code: string,
  name: string,
  scope: DiagnosisScope,
  modifier: DiagnosisModifier = 'none',
): Diagnosis {
  return {
    id: `d-${code}`,
    categoryId: 'c-1',
    code,
    name,
    scope,
    modifier,
    color: '#b91c1c',
    displayOrder: 1,
    suggestedTreatmentIds: [],
  };
}

/** Una muestra del catálogo real: cada alcance y cada modificador. */
export const DIAGNOSES: Diagnosis[] = [
  diagnosis(
    'caries_primer_grado',
    'Caries de primer grado',
    'single_tooth',
    'black_class',
  ),
  diagnosis(
    'caries_segundo_grado',
    'Caries de segundo grado',
    'single_tooth',
    'black_class',
  ),
  diagnosis(
    'movilidad_dental',
    'Movilidad dental',
    'single_tooth',
    'mobility_grade',
  ),
  diagnosis('endodoncia', 'Endodoncia', 'single_tooth'),
  diagnosis(
    'endodoncia_pigmentacion',
    'Endodoncia con pigmentación',
    'single_tooth',
  ),
  diagnosis('gingivitis', 'Gingivitis', 'multiple_teeth'),
  diagnosis('lesion_lengua', 'Lesión de lengua', 'general'),
];

export const DIAGNOSIS_CATALOG: DiagnosisCategory[] = [
  {
    id: 'c-1',
    code: 'hallazgos',
    name: 'Hallazgos',
    displayOrder: 1,
    diagnoses: DIAGNOSES,
  },
];

function condition(code: string, name: string): MedicalCondition {
  return { id: `mc-${code}`, code, name, displayOrder: 1 };
}

export const CONDITIONS: MedicalCondition[] = [
  condition('alergias', 'Alergias'),
  condition('problemas_renales', 'Problemas renales'),
  condition('problemas_cardiacos', 'Problemas cardíacos'),
  condition('diabetes', 'Diabetes'),
  condition('hipertension', 'Hipertensión'),
  condition('asma', 'Asma'),
];

export interface FindingRowData {
  code: string;
  /** Sin pieza = hallazgo general. */
  tooth?: number;
  /** Las filas de un mismo hallazgo de varias piezas comparten grupo. */
  group?: string;
  modifier?: string;
  description?: string;
  xray?: boolean;
  notes?: string;
}

let rows = 0;

/** Una fila del examen dental, como la devuelve PatientsService. */
export function examFinding(data: FindingRowData): DentalExamFinding {
  const found = DIAGNOSES.find((item) => item.code === data.code);
  if (!found) {
    throw new Error(`Diagnóstico de prueba desconocido: ${data.code}`);
  }
  rows += 1;
  return {
    id: `f-${rows}`,
    diagnosisId: found.id,
    diagnosisCode: found.code,
    diagnosisName: found.name,
    diagnosisScope: found.scope,
    diagnosisColor: found.color,
    categoryName: 'Hallazgos',
    toothNumber: data.tooth ?? null,
    toothType: null,
    applicationGroupId: data.group ?? null,
    modifierValue: data.modifier ?? null,
    description: data.description ?? null,
    xrayRequested: data.xray ?? false,
    notes: data.notes ?? null,
  };
}

export function dentalExam(
  findings: FindingRowData[],
  overrides: Partial<DentalExam> = {},
): DentalExam {
  return {
    id: 'exam-1',
    patientId: 'p-ana',
    version: 1,
    kind: 'diagnosis',
    recordedBy: 'doctor-1',
    recordedByName: 'Dra. Lucía Mamani',
    recordedAt: new Date('2026-12-01T15:00:00Z'),
    changeReason: null,
    notes: null,
    findings: findings.map(examFinding),
    ...overrides,
  };
}

export function medicalHistory(
  overrides: Partial<MedicalHistory> = {},
): MedicalHistory {
  return {
    id: 'mh-1',
    patientId: 'p-ana',
    conditions: [],
    otherDiseases: null,
    gestationLmpDate: null,
    gestationTrimester: null,
    anesthesiaReactions: null,
    medications: [],
    updatedAt: new Date('2026-12-01T15:00:00Z'),
    ...overrides,
  };
}

export interface PatientRecordData {
  phone?: string | null;
  email?: string | null;
  hasAccount?: boolean;
  dni?: string | null;
  address?: string | null;
  zona?: string | null;
  ciudad?: string | null;
  emergencyFirstName?: string | null;
  emergencyLastName?: string | null;
  emergencyPhone?: string | null;
  emergencyRelationship?: string | null;
  consultationReason?: string | null;
  familyHistory?: string | null;
  lastDentistVisit?: Date | null;
  lastVisitTreatment?: string | null;
}

/** La ficha de Ana Rojas como la devuelve PatientsService.findOneWithUser. */
export function patientRecord(data: PatientRecordData = {}): PatientWithUser {
  const at = new Date('2026-01-01T12:00:00Z');
  const phone = data.phone === undefined ? '+59170012345' : data.phone;
  const email = data.email === undefined ? 'ana@example.com' : data.email;
  const patient = new Patient(
    'p-ana',
    'u-ana',
    'Ana',
    'Rojas',
    null,
    new Date('1990-05-10T00:00:00Z'),
    null,
    null,
    null,
    data.address ?? null,
    data.zona ?? null,
    data.ciudad ?? null,
    phone,
    data.emergencyFirstName ?? null,
    data.emergencyLastName ?? null,
    data.emergencyPhone ?? null,
    data.emergencyRelationship ?? null,
    data.consultationReason ?? null,
    data.lastDentistVisit ?? null,
    data.lastVisitTreatment ?? null,
    data.familyHistory ?? null,
    'ci',
    data.dni === undefined ? '7654482' : data.dni,
    at,
    at,
    'doctor-1',
    null,
    email,
  );
  return new PatientWithUser(
    'u-ana',
    'Ana Rojas',
    email,
    phone,
    at,
    patient,
    0,
    data.hasAccount ?? false,
  );
}
