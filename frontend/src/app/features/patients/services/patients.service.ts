import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { PatientWithUser, Patient, PatientFieldOptions, PatientProfileStatus, MedicalHistory, HygieneHabits, ClinicalExam, OdontogramEntry } from '../models/patient.model';
import type { DentalExam, DentalExamVersionSummary } from '../models/dental-exam.model';
import type {
  CreatePatientRequest,
  UpdatePatientRequest,
  CreateMedicalHistoryRequest,
  CreateHygieneHabitsRequest,
  CreateClinicalExamRequest,
  CreateOdontogramEntriesRequest,
} from '../models/patient.request';
import type { CreateDentalExamRequest } from '../models/dental-exam.request';
import type { PatientClinicalRecord } from '../models/clinical-record.model';
import type { PatientBrief } from '../models/patient-brief.model';

@Injectable({ providedIn: 'root' })
export class PatientsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.backendUrl}/patients`;

  /** doctorId es un filtro de conveniencia (no de seguridad) — sin él, todos los pacientes. */
  getAll(doctorId?: string): Observable<PatientWithUser[]> {
    return this.http.get<PatientWithUser[]>(this.base, {
      params: doctorId ? { doctorId } : {},
    });
  }

  /** CLI-266: ids de los pacientes que el doctor logueado atendió hace poco, el más reciente primero. */
  /** La ficha con su cuenta, para la página del paciente en el panel. */
  getById(patientId: string): Observable<PatientWithUser> {
    return this.http.get<PatientWithUser>(`${this.base}/${patientId}`);
  }

  /** "Mis datos": el paciente corrige su teléfono o su correo. */
  updateMyContact(data: { phone?: string; email?: string }): Observable<Patient> {
    return this.http.patch<Patient>(`${this.base}/me/contact`, data);
  }

  getRecentlyTreatedIds(): Observable<string[]> {
    return this.http.get<string[]>(`${this.base}/recently-treated`);
  }

  /**
   * Antecedentes, diagnóstico y última visita de varias fichas en una sola
   * llamada (de 1 a 50 ids): lo que el Inicio del doctor muestra de los
   * pacientes del día. Las fichas que no existen no vienen en la respuesta.
   */
  getBriefs(ids: string[]): Observable<PatientBrief[]> {
    return this.http.get<PatientBrief[]>(`${this.base}/briefs`, {
      params: { ids: ids.join(',') },
    });
  }

  getMyPatient(): Observable<Patient> {
    return this.http.get<Patient>(`${this.base}/me`);
  }

  getMyPatientStatus(): Observable<PatientProfileStatus> {
    return this.http.get<PatientProfileStatus>(`${this.base}/me/status`);
  }

  /** CLI-213: historia clínica inicial del paciente logueado, para "Mi perfil". */
  getMyClinicalRecord(): Observable<PatientClinicalRecord> {
    return this.http.get<PatientClinicalRecord>(`${this.base}/me/clinical-record`);
  }

  /** Lugares de nacimiento, zonas y ciudades ya usados (CLI-178). */
  getFieldOptions(): Observable<PatientFieldOptions> {
    return this.http.get<PatientFieldOptions>(`${this.base}/field-options`);
  }

  /** Baja lógica (CLI-184): el paciente deja de verse y de poder entrar, pero no se borra nada. */
  deletePatient(userId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/users/${userId}`);
  }

  createPatient(data: CreatePatientRequest): Observable<Patient> {
    return this.http.post<Patient>(this.base, data);
  }

  updatePatient(patientId: string, data: UpdatePatientRequest): Observable<Patient> {
    return this.http.patch<Patient>(`${this.base}/${patientId}`, data);
  }

  createMedicalHistory(patientId: string, data: CreateMedicalHistoryRequest): Observable<MedicalHistory> {
    return this.http.post<MedicalHistory>(`${this.base}/${patientId}/medical-history`, data);
  }

  getMedicalHistory(patientId: string): Observable<MedicalHistory | null> {
    return this.http.get<MedicalHistory | null>(`${this.base}/${patientId}/medical-history`);
  }

  createHygieneHabits(patientId: string, data: CreateHygieneHabitsRequest): Observable<HygieneHabits> {
    return this.http.post<HygieneHabits>(`${this.base}/${patientId}/hygiene-habits`, data);
  }

  getHygieneHabits(patientId: string): Observable<HygieneHabits | null> {
    return this.http.get<HygieneHabits | null>(`${this.base}/${patientId}/hygiene-habits`);
  }

  createClinicalExam(patientId: string, data: CreateClinicalExamRequest): Observable<ClinicalExam> {
    return this.http.post<ClinicalExam>(`${this.base}/${patientId}/clinical-exams`, data);
  }

  getLatestClinicalExam(patientId: string): Observable<ClinicalExam | null> {
    return this.http.get<ClinicalExam | null>(`${this.base}/${patientId}/clinical-exams/latest`);
  }

  getOdontogramEntries(patientId: string): Observable<OdontogramEntry[]> {
    return this.http.get<OdontogramEntry[]>(`${this.base}/${patientId}/odontogram-entries`);
  }

  createOdontogramEntries(patientId: string, data: CreateOdontogramEntriesRequest): Observable<OdontogramEntry[]> {
    return this.http.post<OdontogramEntry[]>(`${this.base}/${patientId}/odontogram-entries`, data);
  }

  createDentalExam(patientId: string, data: CreateDentalExamRequest): Observable<DentalExam> {
    return this.http.post<DentalExam>(`${this.base}/${patientId}/dental-exams`, data);
  }

  getDentalExamVersions(patientId: string): Observable<DentalExamVersionSummary[]> {
    return this.http.get<DentalExamVersionSummary[]>(`${this.base}/${patientId}/dental-exams`);
  }

  getCurrentDentalExam(patientId: string): Observable<DentalExam | null> {
    return this.http.get<DentalExam | null>(`${this.base}/${patientId}/dental-exams/current`);
  }

  getDentalExam(patientId: string, examId: string): Observable<DentalExam> {
    return this.http.get<DentalExam>(`${this.base}/${patientId}/dental-exams/${examId}`);
  }
}
