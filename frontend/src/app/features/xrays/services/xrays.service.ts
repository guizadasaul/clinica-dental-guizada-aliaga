import { Injectable, inject } from '@angular/core';
import {
  HttpClient,
  HttpEventType,
  type HttpEvent,
  type HttpUploadProgressEvent,
} from '@angular/common/http';
import { filter, map, type Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { PatientXrays, Xray, XrayUploadTicket } from '../models/xray.model';
import type { XrayDetailsRequest, XrayFileRequest } from '../models/xray.request';

/**
 * Radiografías del paciente. Los archivos van directo entre el navegador y
 * R2 con URLs firmadas; por la API solo pasan sus datos.
 */
@Injectable({ providedIn: 'root' })
export class XraysService {
  private readonly http = inject(HttpClient);

  getPatientXrays(patientId: string): Observable<PatientXrays> {
    return this.http.get<PatientXrays>(this.base(patientId));
  }

  /** Paso 1 de subir: reserva las radiografías y dice a dónde va cada archivo. */
  startUploads(patientId: string, files: XrayFileRequest[]): Observable<XrayUploadTicket[]> {
    return this.http.post<XrayUploadTicket[]>(`${this.base(patientId)}/uploads`, { files });
  }

  /** Paso 2: el archivo, directo a R2. Emite el avance de 0 a 100 y termina al llegar. */
  uploadFile(url: string, file: Blob, contentType: string): Observable<number> {
    return this.http
      .put(url, file, {
        headers: { 'Content-Type': contentType },
        observe: 'events',
        reportProgress: true,
        responseType: 'text',
      })
      .pipe(
        filter(
          (e: HttpEvent<string>): e is HttpUploadProgressEvent =>
            e.type === HttpEventType.UploadProgress,
        ),
        map((e) => (e.total ? Math.round((100 * e.loaded) / e.total) : 0)),
      );
  }

  /** Paso 3: la API comprueba lo que llegó y guarda sus datos. Repetirlo no duplica. */
  complete(patientId: string, xrayId: string, details: XrayDetailsRequest): Observable<Xray> {
    return this.http.post<Xray>(`${this.base(patientId)}/${xrayId}/complete`, details);
  }

  update(patientId: string, xrayId: string, details: XrayDetailsRequest): Observable<Xray> {
    return this.http.put<Xray>(`${this.base(patientId)}/${xrayId}`, details);
  }

  delete(patientId: string, xrayId: string): Observable<void> {
    return this.http.delete<void>(`${this.base(patientId)}/${xrayId}`);
  }

  /** "Deshacer" después de eliminar. */
  restore(patientId: string, xrayId: string): Observable<Xray> {
    return this.http.post<Xray>(`${this.base(patientId)}/${xrayId}/restore`, {});
  }

  download(xray: Xray): Observable<Blob> {
    return this.http.get(xray.fileUrl, { responseType: 'blob' });
  }

  private base(patientId: string): string {
    return `${environment.backendUrl}/patients/${patientId}/xrays`;
  }
}
