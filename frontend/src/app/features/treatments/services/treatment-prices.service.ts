import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { TreatmentPrice, TreatmentPriceChange } from '../models/treatment-price.model';

/** Los precios base del catálogo entero (solo el administrador). */
@Injectable({ providedIn: 'root' })
export class TreatmentPricesService {
  private readonly http = inject(HttpClient);
  private readonly url = `${environment.backendUrl}/admin/treatment-prices`;

  getAll(): Observable<TreatmentPrice[]> {
    return this.http.get<TreatmentPrice[]>(this.url);
  }

  /** Guarda todos los cambios o ninguno; devuelve la lista como quedó. */
  update(changes: TreatmentPriceChange[]): Observable<TreatmentPrice[]> {
    return this.http.patch<TreatmentPrice[]>(this.url, { changes });
  }
}
