import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestimonialsService } from './testimonials.service';
import { environment } from '../../../../environments/environment';

describe('TestimonialsService (moderación del admin)', () => {
  let service: TestimonialsService;
  let http: HttpTestingController;
  const base = `${environment.backendUrl}/admin/testimonials`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(TestimonialsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('trae los publicados', () => {
    service.getPublished().subscribe();

    expect(http.expectOne(`${base}/approved`).request.method).toBe('GET');
  });

  it('cambia el estado (también para deshacer, volviendo a "pending")', () => {
    service.setStatus('t-1', 'pending').subscribe();

    const req = http.expectOne(`${base}/t-1/status`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ status: 'pending' });
  });

  it('el globo del menú cuenta los pendientes; si falla, no muestra número', () => {
    service.refreshPendingCount();
    http.expectOne(`${base}/pending`).flush([{ id: 'a' }, { id: 'b' }]);
    expect(service.pendingCount()).toBe(2);
    expect(service.pendingFailed()).toBe(false);

    service.refreshPendingCount();
    http.expectOne(`${base}/pending`).flush('boom', { status: 500, statusText: 'Error' });
    expect(service.pendingCount()).toBeNull();
    expect(service.pendingFailed()).toBe(true);
  });
});
