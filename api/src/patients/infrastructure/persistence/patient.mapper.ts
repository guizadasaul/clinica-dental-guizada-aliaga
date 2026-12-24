import type {
  patients,
  medical_history,
  patient_medical_conditions,
  medical_conditions,
  patient_medications,
  hygiene_habits,
  clinical_exams,
  users,
} from '@prisma/client';
import { Patient } from '../../domain/Patient';
import type { PhoneLoginError } from '../../../auth/domain/value-objects/PhoneLoginError';
import type { MedicalHistory } from '../../domain/MedicalHistory';
import { HygieneHabits } from '../../domain/HygieneHabits';
import { ClinicalExam } from '../../domain/ClinicalExam';
import { PatientWithUser } from '../../domain/PatientWithUser';
import type { PatientBrief } from '../../domain/PatientBrief';
import { gestationTrimesterFor } from '../../domain/gestation.util';

type MedicalHistoryRecord = medical_history & {
  patient_medical_conditions: (patient_medical_conditions & {
    medical_conditions: medical_conditions;
  })[];
  patient_medications: patient_medications[];
};

/** La fila de findBriefs: solo las columnas que el resumen usa. */
type PatientBriefRecord = Pick<patients, 'id'> & {
  _count: { dental_exams: number };
  medical_history: Pick<
    medical_history,
    'other_diseases' | 'anesthesia_reactions' | 'gestation_lmp_date'
  > | null;
  patient_medical_conditions: {
    medical_conditions: Pick<medical_conditions, 'name'>;
  }[];
  /** Ya ordenados por la consulta, en el orden en que se cargaron. */
  patient_medications: Pick<patient_medications, 'drug_name'>[];
  /** Ya filtradas y ordenadas por la consulta: la primera es la última visita. */
  appointments: {
    appointment_datetime: Date;
    treatments: { name: string } | null;
  }[];
};

type PatientRecordWithUser = patients & {
  users: {
    phone: string | null;
    phone_login_error?: string | null;
    phone_shared?: boolean;
    email?: string | null;
  };
};

export class PatientMapper {
  // El teléfono vive en users.phone (CLI-51), no en patients — patients.user_id
  // es 1:1, así que la relación siempre existe.
  static toDomainPatient(r: PatientRecordWithUser): Patient {
    return new Patient(
      r.id,
      r.user_id,
      r.first_name,
      r.last_name_paternal,
      r.last_name_maternal ?? null,
      r.birth_date ?? null,
      r.birth_place ?? null,
      r.sex ?? null,
      r.occupation ?? null,
      r.address ?? null,
      r.zona ?? null,
      r.ciudad ?? null,
      r.users.phone ?? null,
      r.emergency_contact_first_name ?? null,
      r.emergency_contact_last_name ?? null,
      r.emergency_contact_phone ?? null,
      r.emergency_contact_relationship ?? null,
      r.consultation_reason ?? null,
      r.last_dentist_visit ?? null,
      r.last_visit_treatment ?? null,
      r.family_history ?? null,
      r.document_type ?? null,
      r.dni ?? null,
      r.created_at,
      r.updated_at,
      r.assigned_doctor_id ?? null,
      (r.users.phone_login_error as PhoneLoginError | null | undefined) ?? null,
      r.users.email ?? null,
      r.users.phone_shared ?? false,
    );
  }

  static toDomainMedicalHistory(r: MedicalHistoryRecord): MedicalHistory {
    return {
      id: r.id,
      patientId: r.patient_id,
      conditions: r.patient_medical_conditions.map((pmc) => ({
        code: pmc.medical_conditions.code,
        name: pmc.medical_conditions.name,
        notes: pmc.notes ?? null,
      })),
      otherDiseases: r.other_diseases ?? null,
      gestationLmpDate: r.gestation_lmp_date ?? null,
      gestationTrimester: r.gestation_lmp_date
        ? gestationTrimesterFor(r.gestation_lmp_date)
        : null,
      anesthesiaReactions: r.anesthesia_reactions ?? null,
      medications: r.patient_medications.map((m) => ({
        id: m.id,
        drugName: m.drug_name,
        dose: m.dose ?? null,
        frequency: m.frequency ?? null,
        startedAt: m.started_at ?? null,
      })),
      updatedAt: r.updated_at,
    };
  }

  /**
   * Sin registro de antecedentes no se informan condiciones ni medicamentos,
   * igual que findMedicalHistory devuelve null aunque queden filas sueltas en
   * patient_medical_conditions o patient_medications. El embarazo se calcula
   * a la fecha `asOf`, como el trimestre de la ficha.
   */
  static toDomainPatientBrief(
    r: PatientBriefRecord,
    asOf: Date = new Date(),
  ): PatientBrief {
    const history = r.medical_history;
    const lastVisit = r.appointments.at(0);
    const lmp = history?.gestation_lmp_date ?? null;
    return {
      patientId: r.id,
      hasMedicalHistory: history !== null,
      conditions: history
        ? r.patient_medical_conditions.map((c) => c.medical_conditions.name)
        : [],
      otherDiseases: history?.other_diseases ?? null,
      anesthesiaReactions: history?.anesthesia_reactions ?? null,
      medications: history ? r.patient_medications.map((m) => m.drug_name) : [],
      pregnant: lmp !== null && gestationTrimesterFor(lmp, asOf) !== null,
      dentalExamsCount: r._count.dental_exams,
      lastVisit: lastVisit
        ? {
            date: lastVisit.appointment_datetime,
            treatmentName: lastVisit.treatments?.name ?? null,
          }
        : null,
    };
  }

  static toDomainHygieneHabits(r: hygiene_habits): HygieneHabits {
    return new HygieneHabits(
      r.id,
      r.patient_id,
      r.uses_toothbrush,
      r.brushing_frequency ?? null,
      r.uses_dental_floss,
      r.uses_toothpick,
      r.brushes_tongue,
      r.uses_mouthwash,
      r.updated_at,
    );
  }

  static toDomainClinicalExam(r: clinical_exams): ClinicalExam {
    return new ClinicalExam(
      r.id,
      r.patient_id,
      r.tartar,
      r.saburra,
      r.bacterial_plaque,
      r.halitosis,
      r.occlusion ?? null,
      r.exam_date,
      r.created_at,
    );
  }

  static toDomainPatientWithUser(
    u: users & {
      patients: (patients & { _count: { dental_exams: number } }) | null;
    },
  ): PatientWithUser {
    return new PatientWithUser(
      u.id,
      u.display_name ?? null,
      u.email ?? null,
      u.phone ?? null,
      u.created_at,
      u.patients
        ? PatientMapper.toDomainPatient({ ...u.patients, users: u })
        : null,
      u.patients?._count.dental_exams ?? 0,
      u.auth_user_id !== null,
    );
  }
}
