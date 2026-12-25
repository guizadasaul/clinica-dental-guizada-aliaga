import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type {
  AdminDoctorDetail,
  AdminDoctorSummary,
  AssistantAdminAccessStatus,
  CreateDoctorResult,
} from '../models/admin-doctor.model';
import type { CreateDoctorRequest, UpdateDoctorRequest } from '../models/admin-doctor.request';
import type { InviteChannel } from '../../patient-invites/services/patient-invites.service';
import type { CreateInviteResponse } from '../../patient-invites/models/invite.model';
import type { WhatsappAssistantStatus } from '../../settings/models/whatsapp-assistant.model';

@Injectable({ providedIn: 'root' })
export class AdminDoctorsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.backendUrl}/admin/doctors`;

  getAll(): Observable<AdminDoctorSummary[]> {
    return this.http.get<AdminDoctorSummary[]>(this.base);
  }

  getById(id: string): Observable<AdminDoctorDetail> {
    return this.http.get<AdminDoctorDetail>(`${this.base}/${id}`);
  }

  create(data: CreateDoctorRequest): Observable<CreateDoctorResult> {
    return this.http.post<CreateDoctorResult>(this.base, data);
  }

  update(id: string, data: UpdateDoctorRequest): Observable<AdminDoctorDetail> {
    return this.http.patch<AdminDoctorDetail>(`${this.base}/${id}`, data);
  }

  /** Manda (o reenvía) el link de invitación al doctor por el canal elegido. Devuelve `whatsappUrl` solo para WhatsApp. */
  createInvite(id: string, channel: InviteChannel): Observable<CreateInviteResponse> {
    return this.http.post<CreateInviteResponse>(`${this.base}/${id}/invites`, { channel });
  }

  /** CLI-201: vuelve a habilitar a un doctor dado de baja. */
  reactivate(id: string): Observable<AdminDoctorDetail> {
    return this.http.patch<AdminDoctorDetail>(`${this.base}/${id}/reactivate`, {});
  }

  deactivate(id: string): Observable<AdminDoctorDetail> {
    return this.http.patch<AdminDoctorDetail>(`${this.base}/${id}/deactivate`, {});
  }

  /** El asistente por WhatsApp de ese doctor: si lo tiene activado y qué número vinculó. */
  getWhatsappAssistant(id: string): Observable<WhatsappAssistantStatus> {
    return this.http.get<WhatsappAssistantStatus>(`${this.base}/${id}/whatsapp-assistant`);
  }

  /** Al desactivarlo el doctor pierde el número vinculado. */
  setWhatsappAssistant(id: string, enabled: boolean): Observable<WhatsappAssistantStatus> {
    return this.http.patch<WhatsappAssistantStatus>(`${this.base}/${id}/whatsapp-assistant`, { enabled });
  }

  /** Si ese doctor tiene el permiso de administrador en el asistente. */
  getAssistantAdminAccess(id: string): Observable<AssistantAdminAccessStatus> {
    return this.http.get<AssistantAdminAccessStatus>(`${this.base}/${id}/assistant-admin-access`);
  }

  /** Solo cambia lo que el asistente le responde: su cuenta y su panel quedan igual. */
  setAssistantAdminAccess(id: string, enabled: boolean): Observable<AssistantAdminAccessStatus> {
    return this.http.patch<AssistantAdminAccessStatus>(`${this.base}/${id}/assistant-admin-access`, {
      enabled,
    });
  }
}
