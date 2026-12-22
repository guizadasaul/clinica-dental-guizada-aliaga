/** La última vez que el paciente vino a la clínica, antes de hoy. */
export interface PatientBriefLastVisit {
  /** Fecha y hora de esa cita. */
  date: Date;
  /** null si la cita no tenía un tratamiento elegido. */
  treatmentName: string | null;
}

/**
 * Lo que el Inicio del doctor muestra de cada paciente del día, para pedirlo
 * de una vez por varias fichas: antecedentes (con medicamentos y embarazo),
 * si ya tiene diagnóstico y su última visita. El saldo no va aquí: sale de
 * Finanzas.
 */
export interface PatientBrief {
  patientId: string;
  /** false si nunca se cargaron los antecedentes: no es lo mismo que "sin condiciones". */
  hasMedicalHistory: boolean;
  /** Nombres del catálogo de condiciones médicas, en el orden del catálogo. */
  conditions: string[];
  otherDiseases: string | null;
  /** Tri-estado (Sí / No / No sabe): null también es "no sabe". */
  anesthesiaReactions: boolean | null;
  /** Nombre de cada medicamento que toma, en el orden en que se cargaron. Sin antecedentes, []. */
  medications: string[];
  /** true si la fecha de última menstruación da hoy un trimestre de gestación. Sin antecedentes, false. */
  pregnant: boolean;
  /** 0 = el paciente sigue sin diagnóstico. */
  dentalExamsCount: number;
  /** null si es su primera visita. */
  lastVisit: PatientBriefLastVisit | null;
}
