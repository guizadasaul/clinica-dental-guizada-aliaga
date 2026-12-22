import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from '../../../../environments/environment';
import { PatientsService } from './patients.service';
import type { PatientBrief } from '../models/patient-brief.model';

describe('PatientsService.getBriefs', () => {
  function setup() {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    return {
      service: TestBed.inject(PatientsService),
      http: TestBed.inject(HttpTestingController),
    };
  }

  it('pide las fichas en una sola llamada, con los ids separados por coma', () => {
    const { service, http } = setup();
    const brief: PatientBrief = {
      patientId: 'a',
      hasMedicalHistory: true,
      conditions: ['Asma'],
      otherDiseases: null,
      anesthesiaReactions: false,
      medications: ['Warfarina 5 mg'],
      pregnant: true,
      dentalExamsCount: 2,
      lastVisit: { date: '2026-10-06T14:00:00.000Z', treatmentName: null },
    };
    let received: PatientBrief[] | undefined;

    service.getBriefs(['a', 'b', 'c']).subscribe((briefs) => (received = briefs));

    const request = http.expectOne(`${environment.backendUrl}/patients/briefs?ids=a,b,c`);
    expect(request.request.method).toBe('GET');
    request.flush([brief]);
    expect(received).toEqual([brief]);
    http.verify();
  });

  it('con una sola ficha no agrega comas', () => {
    const { service, http } = setup();

    service.getBriefs(['solo']).subscribe();

    const request = http.expectOne(
      (req) => req.url === `${environment.backendUrl}/patients/briefs`,
    );
    expect(request.request.params.get('ids')).toBe('solo');
    request.flush([]);
    http.verify();
  });
});
