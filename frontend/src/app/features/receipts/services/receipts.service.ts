import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { Receipt, ReceiptList } from '../models/receipt.model';
import type { ReceiptFilters } from '../models/receipt.request';

/** Los recibos guardados. Solo lectura: se emiten al registrar cada pago. */
@Injectable({ providedIn: 'root' })
export class ReceiptsService {
  private readonly http = inject(HttpClient);
  private readonly base = `${environment.backendUrl}/receipts`;

  list(filters: ReceiptFilters): Observable<ReceiptList> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(filters)) {
      if (value) {
        params = params.set(key, value);
      }
    }
    return this.http.get<ReceiptList>(this.base, { params });
  }

  getOne(paymentId: string): Observable<Receipt> {
    return this.http.get<Receipt>(`${this.base}/${paymentId}`);
  }

  /** El de un pago del paciente logueado. */
  getMine(paymentId: string): Observable<Receipt> {
    return this.http.get<Receipt>(`${environment.backendUrl}/patients/me/receipts/${paymentId}`);
  }
}
