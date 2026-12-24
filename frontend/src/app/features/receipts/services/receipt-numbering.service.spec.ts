import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../../environments/environment';
import { ReceiptNumberingService } from './receipt-numbering.service';

describe('ReceiptNumberingService', () => {
  it('lee y cambia el próximo número', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const service = TestBed.inject(ReceiptNumberingService);
    const http = TestBed.inject(HttpTestingController);
    const url = `${environment.backendUrl}/admin/receipt-numbering`;

    service.get().subscribe();
    http.expectOne({ method: 'GET', url }).flush({});
    service.setNext(12501).subscribe();
    const put = http.expectOne({ method: 'PUT', url });
    expect(put.request.body).toEqual({ nextNumber: 12501 });
    put.flush({});

    http.verify();
  });
});
