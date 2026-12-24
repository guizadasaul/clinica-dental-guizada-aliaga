import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { TreatmentPricesService } from './treatment-prices.service';

describe('TreatmentPricesService', () => {
  const url = `${environment.backendUrl}/admin/treatment-prices`;

  it('pide la lista y manda solo los cambios', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(TreatmentPricesService);
    const http = TestBed.inject(HttpTestingController);

    service.getAll().subscribe();
    http.expectOne({ method: 'GET', url }).flush([]);
    service.update([{ treatmentId: 't-1', basePrice: 300 }]).subscribe();
    const req = http.expectOne({ method: 'PATCH', url });
    expect(req.request.body).toEqual({ changes: [{ treatmentId: 't-1', basePrice: 300 }] });
    req.flush([]);
    http.verify();
  });
});
