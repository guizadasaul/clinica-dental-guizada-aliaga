import type { PatientFieldOptions } from './place-names';
import type { CreatePlaceholderUserData } from '../../auth/domain/UserRepository';
import type { Patient } from './Patient';
import type { MedicalHistory } from './MedicalHistory';
import type { HygieneHabits } from './HygieneHabits';
import type { ClinicalExam } from './ClinicalExam';
import type { PatientWithUser } from './PatientWithUser';
import type { PatientBrief } from './PatientBrief';
import type { OdontogramEntry } from './OdontogramEntry';
import type { ToothProcedure } from './ToothProcedure';
import type {
  DentalExam,
  DentalExamKind,
  DentalExamVersionSummary,
} from './DentalExam';

export interface CreatePatientData {
  firstName: string;
  lastNamePaternal: string;
  lastNameMaternal?: string;
  birthDate: Date;
  birthPlace?: string;
  sex?: string;
  occupation?: string;
  address?: string;
  zona?: string;
  ciudad?: string;
  phone?: string;
  /** Correo de contacto (CLI-181): va a users.email, no a patients. */
  email?: string;
  emergencyContactFirstName?: string;
  emergencyContactLastName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelationship?: string;
  consultationReason?: string;
  lastDentistVisit?: Date;
  lastVisitTreatment?: string;
  familyHistory?: string;
  /** Los dos o ninguno; null los quita. */
  documentType?: string | null;
  dni?: string | null;
  /** CLI-58: el doctor que hace el alta manual, si quien crea la ficha es odontólogo. */
  assignedDoctorId?: string;
}

export interface UpdatePatientData {
  firstName?: string;
  lastNamePaternal?: string;
  lastNameMaternal?: string;
  birthDate?: Date;
  birthPlace?: string;
  sex?: string;
  occupation?: string;
  address?: string;
  zona?: string;
  ciudad?: string;
  /** null lo quita. */
  phone?: string | null;
  emergencyContactFirstName?: string;
  emergencyContactLastName?: string;
  emergencyContactPhone?: string;
  emergencyContactRelationship?: string;
  consultationReason?: string;
  lastDentistVisit?: Date;
  lastVisitTreatment?: string;
  familyHistory?: string;
  /** Los dos o ninguno; null los quita. */
  documentType?: string | null;
  dni?: string | null;
}

/** Ya resuelta contra el catálogo (medicalConditionId, no el code) — el service hace esa resolución. */
export interface MedicalConditionEntryData {
  medicalConditionId: string;
  notes?: string;
}

export interface PatientMedicationData {
  drugName: string;
  dose?: string;
  frequency?: string;
  startedAt?: Date;
}

export interface MedicalHistoryData {
  /** Reemplaza el conjunto completo — igual semántica que los booleanos de antes (CLI-50). */
  conditions?: MedicalConditionEntryData[];
  otherDiseases?: string;
  gestationLmpDate?: Date;
  // Tri-estado (Sí / No / No sabe) — `null` es un valor legítimo, distinto
  // de "no enviado" (`undefined`).
  anesthesiaReactions?: boolean | null;
  medications?: PatientMedicationData[];
}

export interface HygieneHabitsData {
  usesToothbrush?: boolean;
  brushingFrequency?: string;
  usesDentalFloss?: boolean;
  usesToothpick?: boolean;
  brushesTongue?: boolean;
  usesMouthwash?: boolean;
}

export interface ClinicalExamData {
  tartar?: boolean;
  saburra?: boolean;
  bacterialPlaque?: boolean;
  halitosis?: boolean;
  occlusion?: string;
}

export interface OdontogramEntryData {
  toothNumber: number;
  toothType?: string;
  toothCondition: string;
  /** Opcional (CLI-52) — solo lo llena el endpoint manual viejo, createToothProcedure ya no necesita rellenarlo. */
  diagnosisDescription?: string;
  treatmentId?: string;
  customPrice?: number;
  notes?: string;
}

export interface DentalExamFindingData {
  diagnosisId: string;
  toothNumber?: number;
  toothType?: string;
  applicationGroupId?: string;
  modifierValue?: string;
  description?: string;
  xrayRequested?: boolean;
  notes?: string;
}

export interface CreateDentalExamData {
  findings: DentalExamFindingData[];
  /** Sin valor: `diagnosis` si es la primera versión del paciente, `correction` si no (CLI-109). */
  kind?: DentalExamKind;
  changeReason?: string;
  notes?: string;
}

export interface CreateToothProcedureData {
  toothNumber: number | null;
  treatmentId: string;
  priceCharged: number;
  /** Para aplicaciones por unidad/caja (CLI-41) — price_charged = quantity × base_price. 1 para el resto. */
  quantity?: number;
  procedureDate?: Date;
  /** Códigos de tooth_surfaces (CLI-49) — [] o undefined si ninguna. */
  surfaceCodes?: string[];
  notes?: string;
  performedBy: string;
  /** CLI-226: la fila del presupuesto que cumple. */
  quoteItemId?: string;
}

export interface ToothProcedureGroupMember {
  toothNumber: number;
  /** Códigos de tooth_surfaces (CLI-49) — [] o undefined si ninguna. */
  surfaceCodes?: string[];
  /** CLI-226: la fila del presupuesto (de esta pieza) que cumple. */
  quoteItemId?: string;
}

/**
 * Una aplicación multiple_teeth: un precio (a nivel de grupo, CLI-53) y una
 * fila de tooth_procedures por diente colgando de él, cada una con SUS
 * PROPIAS superficies (CLI-41) pero sin precio propio.
 */
export interface CreateToothProcedureGroupData {
  treatmentId: string;
  teeth: ToothProcedureGroupMember[];
  priceCharged: number;
  procedureDate?: Date;
  notes?: string;
  performedBy: string;
}

/** Lo que se registra: filas sueltas, o un grupo multi-diente con un precio (CLI-226). */
export type ToothProceduresToCreate =
  | { kind: 'rows'; rows: CreateToothProcedureData[] }
  | { kind: 'group'; group: CreateToothProcedureGroupData };

/** Lo que impide dar de baja a un paciente (CLI-184). */
export interface PatientDeletionBlockers {
  /** Citas confirmadas o en espera con fecha futura. */
  futureAppointments: number;
  /** Saldo pendiente de sus presupuestos activos, en la moneda de los presupuestos. */
  balance: number;
}

export interface IPatientRepository {
  /** CLI-58: doctorId es un filtro de conveniencia, no de seguridad — sin él devuelve todos los pacientes, igual que siempre (visibilidad compartida). */
  findAllWithUsers(doctorId?: string): Promise<PatientWithUser[]>;
  /**
   * CLI-266: los pacientes a los que el doctor les hizo un tratamiento, el más
   * reciente primero (por fecha del tratamiento), sin fichas eliminadas.
   */
  findRecentlyTreatedIds(doctorId: string, limit: number): Promise<string[]>;
  /**
   * El resumen de varias fichas en una sola consulta: antecedentes (con
   * medicamentos y embarazo), cantidad de diagnósticos y la última visita
   * (cita confirmada o atendida) anterior
   * a `visitsBefore`. Las fichas que no existen o están dadas de baja no
   * vienen, y el orden no está garantizado.
   */
  findBriefs(patientIds: string[], visitsBefore: Date): Promise<PatientBrief[]>;
  /** Lugares de nacimiento, zonas y ciudades ya usados, el más usado primero (CLI-178). */
  findFieldOptions(): Promise<PatientFieldOptions>;
  findPatientById(id: string): Promise<Patient | null>;
  /** La ficha con su cuenta, igual que una fila de findAllWithUsers; null si no existe o está dada de baja. */
  findWithUserByPatientId(patientId: string): Promise<PatientWithUser | null>;
  findByUserId(userId: string): Promise<Patient | null>;
  create(userId: string, data: CreatePatientData): Promise<Patient>;
  /** Paciente nuevo sin cuenta ni reserva previa (CLI-171): usuario placeholder + ficha, atómico. */
  createWithPlaceholderUser(
    user: CreatePlaceholderUserData,
    data: CreatePatientData,
  ): Promise<Patient>;
  /** Ficha por (tipo de documento, número) — la clave única real del paciente. */
  findByDocument(documentType: string, dni: string): Promise<Patient | null>;
  /** Citas futuras y saldo pendiente del paciente (por users.id; 0 y 0 si no tiene ficha). */
  findDeletionBlockers(userId: string): Promise<PatientDeletionBlockers>;
  /**
   * Baja lógica (CLI-184), en una sola transacción: marca la ficha
   * (deleted_at / deleted_by), deja la cuenta inactiva, revoca los canales de
   * chat e invalida las invitaciones pendientes. No borra ninguna fila.
   */
  softDeletePatient(userId: string, deletedBy: string): Promise<void>;
  /** null si el patientId no existe. */
  updatePatient(id: string, data: UpdatePatientData): Promise<Patient | null>;
  upsertMedicalHistory(
    patientId: string,
    data: MedicalHistoryData,
  ): Promise<MedicalHistory>;
  findMedicalHistory(patientId: string): Promise<MedicalHistory | null>;
  upsertHygieneHabits(
    patientId: string,
    data: HygieneHabitsData,
  ): Promise<HygieneHabits>;
  findHygieneHabits(patientId: string): Promise<HygieneHabits | null>;
  createClinicalExam(
    patientId: string,
    data: ClinicalExamData,
  ): Promise<ClinicalExam>;
  /** El examen clínico más reciente (upsert por día — puede haber uno distinto por fecha). */
  findLatestClinicalExam(patientId: string): Promise<ClinicalExam | null>;
  /** CLI-213: el examen clínico más antiguo — el de la primera visita. */
  findFirstClinicalExam(patientId: string): Promise<ClinicalExam | null>;
  createOdontogramEntries(
    patientId: string,
    entries: OdontogramEntryData[],
  ): Promise<OdontogramEntry[]>;
  findOdontogramEntries(patientId: string): Promise<OdontogramEntry[]>;
  /** Filas sueltas (single_tooth/general/arcadas), cada una con su propio precio. */
  createToothProcedures(
    patientId: string,
    data: CreateToothProcedureData[],
  ): Promise<ToothProcedure[]>;
  /** Crea el application_groups (precio del grupo) + una fila de tooth_procedures por diente, sin precio propio. */
  createToothProcedureGroup(
    patientId: string,
    data: CreateToothProcedureGroupData,
  ): Promise<ToothProcedure[]>;
  findToothProcedures(patientId: string): Promise<ToothProcedure[]>;
  /** Aditivo — a diferencia de createOdontogramEntries, no borra las entries existentes del paciente. */
  appendOdontogramEntries(
    patientId: string,
    entries: OdontogramEntryData[],
  ): Promise<OdontogramEntry[]>;
  /** Append-only: siempre crea la versión max(version)+1, nunca actualiza una existente. */
  createDentalExam(
    patientId: string,
    recordedBy: string,
    data: CreateDentalExamData,
  ): Promise<DentalExam>;
  findDentalExamVersions(
    patientId: string,
  ): Promise<DentalExamVersionSummary[]>;
  findCurrentDentalExam(patientId: string): Promise<DentalExam | null>;
  /** null si el examId no existe o no pertenece al paciente. */
  findDentalExam(patientId: string, examId: string): Promise<DentalExam | null>;
}

export const PatientRepository = Symbol('IPatientRepository');
