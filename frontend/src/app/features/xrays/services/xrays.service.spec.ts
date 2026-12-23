import { TestBed } from '@angular/core/testing';
import { HttpEventType, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../../environments/environment';
import { xrayFixture } from '../testing';
import { XraysService } from './xrays.service';

const BASE = `${environment.backendUrl}/patients/p1/xrays`;
const DETAILS = { takenDate: '2026-10-12', toothNumbers: [36] };

describe('XraysService', () => {
  let service: XraysService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(XraysService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('cada acción va a su endpoint', () => {
    const file = {
      fileName: 'a.jpg',
      contentType: 'image/jpeg' as const,
      sizeBytes: 1,
      hasThumbnail: true,
    };
    service.getPatientXrays('p1').subscribe();
    service.startUploads('p1', [file]).subscribe();
    service.complete('p1', 'x1', DETAILS).subscribe();
    service.update('p1', 'x1', DETAILS).subscribe();
    service.delete('p1', 'x1').subscribe();
    service.restore('p1', 'x1').subscribe();

    expect(http.expectOne({ method: 'GET', url: BASE })).toBeTruthy();
    expect(http.expectOne({ method: 'POST', url: `${BASE}/uploads` }).request.body).toEqual({
      files: [file],
    });
    expect(http.expectOne({ method: 'POST', url: `${BASE}/x1/complete` }).request.body).toEqual(
      DETAILS,
    );
    expect(http.expectOne({ method: 'PUT', url: `${BASE}/x1` }).request.body).toEqual(DETAILS);
    expect(http.expectOne({ method: 'DELETE', url: `${BASE}/x1` })).toBeTruthy();
    expect(http.expectOne({ method: 'POST', url: `${BASE}/x1/restore` })).toBeTruthy();
  });

  it('sube el archivo con el tipo firmado e informa el avance', () => {
    const progress: number[] = [];
    const done = vi.fn();
    service.uploadFile('https://r2.test/put', new Blob(['x']), 'image/png').subscribe({
      next: (p) => progress.push(p),
      complete: done,
    });

    const req = http.expectOne({ method: 'PUT', url: 'https://r2.test/put' });
    expect(req.request.headers.get('Content-Type')).toBe('image/png');
    req.event({ type: HttpEventType.UploadProgress, loaded: 1, total: 3 });
    req.event({ type: HttpEventType.UploadProgress, loaded: 2 });
    req.flush('');

    expect(progress).toEqual([33, 0]);
    expect(done).toHaveBeenCalled();
  });

  it('descarga el original como archivo', () => {
    service.download(xrayFixture()).subscribe();

    expect(http.expectOne('https://r2.test/x1').request.responseType).toBe('blob');
  });
});
