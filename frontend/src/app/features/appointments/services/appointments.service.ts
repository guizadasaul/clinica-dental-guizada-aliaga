import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  PatientAppointment,
  PatientAppointmentsOverview,
  TimeBlock,
} from '../models/appointment.model';
import type {
  CreateDoctorAppointmentRequest,
  CreateTimeBlockRequest,
  RescheduleDoctorAppointmentRequest,
} from '../models/appointment.request';

export interface AgendaFilters {
  status?: string;
  from?: string;
  to?: string;
  /** CLI-64: solo tiene efecto si quien pide la agenda es admin — un odontólogo siempre ve la suya (lo aplica el backend). */
  doctorId?: string;
  /** CLI-110: `all` = agenda común (todos los doctores); sin valor = la propia. */
  scope?: 'mine' | 'all';
}

@Injectable({ providedIn: 'root' })
export class AppointmentsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.backendUrl}/appointments`;

  getAgenda(filters: AgendaFilters = {}): Observable<AppointmentAgendaItem[]> {
    const params: Record<string, string> = {};
    if (filters.status) {
      params['status'] = filters.status;
    }
    if (filters.from) {
      params['from'] = filters.from;
    }
    if (filters.to) {
      params['to'] = filters.to;
    }
    if (filters.doctorId) {
      params['doctorId'] = filters.doctorId;
    }
    if (filters.scope) {
      params['scope'] = filters.scope;
    }
    return this.http.get<AppointmentAgendaItem[]>(this.base, { params });
  }

  /** CLI-195: los horarios que el doctor apartó, entre dos días de la clínica (YYYY-MM-DD). */
  getTimeBlocks(from: string, to: string): Observable<TimeBlock[]> {
    return this.http.get<TimeBlock[]>(`${this.base}/blocks`, { params: { from, to } });
  }

  /** CLI-195: aparta un horario de la agenda propia. */
  createTimeBlock(request: CreateTimeBlockRequest): Observable<TimeBlock> {
    return this.http.post<TimeBlock>(`${this.base}/blocks`, request);
  }

  /** CLI-195: quita un horario apartado propio. */
  deleteTimeBlock(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/blocks/${id}`);
  }

  /** CLI-148: el doctor agenda una cita para un paciente, o para alguien que todavía no tiene ficha. */
  createByDoctor(request: CreateDoctorAppointmentRequest): Observable<AppointmentAgendaItem> {
    return this.http.post<AppointmentAgendaItem>(`${this.base}/doctor`, request);
  }

  /** Una cita propia, para empezar la ficha de quien la pidió. */
  getOwn(id: string): Observable<AppointmentAgendaItem> {
    return this.http.get<AppointmentAgendaItem>(`${this.base}/doctor/${id}`);
  }

  /** Une una cita propia sin ficha al paciente. */
  linkPatient(id: string, patientId: string): Observable<AppointmentAgendaItem> {
    return this.http.post<AppointmentAgendaItem>(`${this.base}/doctor/${id}/patient`, { patientId });
  }

  /** CLI-149: mueve una cita confirmada propia a otro horario. */
  rescheduleByDoctor(
    id: string,
    request: RescheduleDoctorAppointmentRequest,
  ): Observable<AppointmentAgendaItem> {
    return this.http.patch<AppointmentAgendaItem>(`${this.base}/doctor/${id}`, request);
  }

  /** CLI-149: cancela una cita confirmada propia (idempotente). */
  cancelByDoctor(id: string, reason?: string): Observable<AppointmentAgendaItem> {
    return this.http.post<AppointmentAgendaItem>(
      `${this.base}/doctor/${id}/cancel`,
      reason ? { reason } : {},
    );
  }

  /** CLI-208: "No asistió" en una cita propia que ya pasó, y su reversa. */
  markNoShow(id: string): Observable<AppointmentAgendaItem> {
    return this.http.post<AppointmentAgendaItem>(`${this.base}/doctor/${id}/no-show`, {});
  }

  undoNoShow(id: string): Observable<AppointmentAgendaItem> {
    return this.http.delete<AppointmentAgendaItem>(`${this.base}/doctor/${id}/no-show`);
  }

  /** CLI-209: registro de visitas del paciente logueado — todas las pasadas, la más reciente primero, incluidas las "No asistió". */
  getMyPast(): Observable<PatientAppointment[]> {
    return this.http.get<PatientAppointment[]>(`${environment.backendUrl}/patients/me/appointments`, {
      params: { scope: 'past' },
    });
  }

  /** CLI-153: próximas citas confirmadas del paciente logueado, la más cercana primero. */
  getMyUpcoming(): Observable<PatientAppointment[]> {
    return this.http.get<PatientAppointment[]>(
      `${environment.backendUrl}/patients/me/appointments`,
    );
  }

  /** CLI-260: citas de un paciente vistas por el doctor (con o sin cuenta). */
  getPatientAppointments(patientId: string): Observable<PatientAppointmentsOverview> {
    return this.http.get<PatientAppointmentsOverview>(
      `${environment.backendUrl}/patients/${patientId}/appointments`,
    );
  }

  /** CLI-148: horario de atención del doctor logueado. */
  getMySchedule(): Observable<DoctorScheduleBlock[]> {
    return this.http.get<DoctorScheduleBlock[]>(`${this.base}/my-schedule`);
  }
}
