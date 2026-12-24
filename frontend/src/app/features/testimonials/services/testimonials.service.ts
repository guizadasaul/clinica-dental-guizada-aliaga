import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import type { Observable } from 'rxjs';
import { environment } from '../../../../environments/environment';
import type { TestimonialResponse, TestimonialStatus } from '../models/testimonial.model';
import type { CreateTestimonialRequest } from '../models/testimonial.request';

@Injectable({ providedIn: 'root' })
export class TestimonialsService {
  private readonly http = inject(HttpClient);
  private readonly publicBase = `${environment.backendUrl}/public/testimonials`;
  private readonly adminBase = `${environment.backendUrl}/admin/testimonials`;

  submit(data: CreateTestimonialRequest): Observable<TestimonialResponse> {
    return this.http.post<TestimonialResponse>(this.publicBase, data);
  }

  getApproved(): Observable<TestimonialResponse[]> {
    return this.http.get<TestimonialResponse[]>(this.publicBase);
  }

  /** Requiere sesión de administrador (SupabaseAuthGuard + RolesGuard en el backend). */
  getPending(): Observable<TestimonialResponse[]> {
    return this.http.get<TestimonialResponse[]>(`${this.adminBase}/pending`);
  }

  /** Los ya publicados en la página, para poder ocultar uno (admin). */
  getPublished(): Observable<TestimonialResponse[]> {
    return this.http.get<TestimonialResponse[]>(`${this.adminBase}/approved`);
  }

  /** Cambia el estado de un comentario: aprobar, rechazar u ocultar, y deshacer volviendo al anterior. */
  setStatus(id: string, status: TestimonialStatus): Observable<TestimonialResponse> {
    return this.http.patch<TestimonialResponse>(`${this.adminBase}/${id}/status`, { status });
  }

  /** Cuántos esperan revisión: el globo de "Comentarios" en el menú del admin. */
  readonly pendingCount = signal<number | null>(null);
  /** La última consulta falló: distingue "no se sabe" de "todavía carga". */
  readonly pendingFailed = signal(false);

  refreshPendingCount(): void {
    this.pendingFailed.set(false);
    this.getPending().subscribe({
      next: (list) => this.pendingCount.set(list.length),
      error: () => {
        this.pendingCount.set(null);
        this.pendingFailed.set(true);
      },
    });
  }

  approve(id: string): Observable<TestimonialResponse> {
    return this.http.patch<TestimonialResponse>(`${this.adminBase}/${id}/status`, {
      status: 'approved',
    });
  }

  reject(id: string): Observable<TestimonialResponse> {
    return this.http.patch<TestimonialResponse>(`${this.adminBase}/${id}/status`, {
      status: 'rejected',
    });
  }
}
