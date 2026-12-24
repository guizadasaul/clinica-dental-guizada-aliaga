import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { ReceiptNumbering } from '../models/receipt-numbering.model';

/** Desde qué número siguen los recibos (solo el administrador). */
@Injectable({ providedIn: 'root' })
export class ReceiptNumberingService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.backendUrl}/admin/receipt-numbering`;

  get(): Observable<ReceiptNumbering> {
    return this.http.get<ReceiptNumbering>(this.url);
  }

  setNext(nextNumber: number): Observable<ReceiptNumbering> {
    return this.http.put<ReceiptNumbering>(this.url, { nextNumber });
  }
}
