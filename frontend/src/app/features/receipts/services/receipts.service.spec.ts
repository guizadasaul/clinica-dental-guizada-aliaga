import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { ReceiptsService } from './receipts.service';

describe('ReceiptsService', () => {
  let service: ReceiptsService;
  let http: HttpTestingController;
  const base = environment.backendUrl;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(ReceiptsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('manda solo los filtros que tienen valor', () => {
    service.list({ search: 'ana', from: '', to: '2026-12-23', page: 2 }).subscribe();

    const req = http.expectOne((r) => r.url === `${base}/receipts`);
    expect(req.request.params.toString()).toBe('search=ana&to=2026-12-23&page=2');
    req.flush({ items: [], total: 0, totalAmount: 0, page: 2, pageSize: 20 });
  });

  it('el doctor y el paciente piden el recibo por su propia ruta', () => {
    service.getOne('pay-1').subscribe();
    service.getMine('pay-1').subscribe();

    http.expectOne(`${base}/receipts/pay-1`).flush({});
    http.expectOne(`${base}/patients/me/receipts/pay-1`).flush({});
  });
});
