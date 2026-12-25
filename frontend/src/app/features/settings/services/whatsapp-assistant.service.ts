import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { WhatsappAssistantStatus, WhatsappLinkCode } from '../models/whatsapp-assistant.model';

/** El asistente por WhatsApp de quien tiene la sesión: su estado, vincular un número y desvincularlo. */
@Injectable({ providedIn: 'root' })
export class WhatsappAssistantService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.backendUrl}/chat/channel-links`;

  getStatus(): Observable<WhatsappAssistantStatus> {
    return this.http.get<WhatsappAssistantStatus>(`${this.base}/whatsapp`);
  }

  /** Un código nuevo deja sin efecto el anterior. */
  requestCode(): Observable<WhatsappLinkCode> {
    return this.http.post<WhatsappLinkCode>(`${this.base}/whatsapp`, {});
  }

  unlink(linkId: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/${linkId}`);
  }
}
