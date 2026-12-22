import { TestBed } from '@angular/core/testing';
import { provideRouter, RedirectCommand, Router, convertToParamMap, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { patientRecordResolver } from './patient-record.resolver';
import { PatientsService } from './patients.service';
import type { PatientWithUser } from '../models/patient.model';

function resolve(getById: (id: string) => Observable<PatientWithUser>, id: string | null = 'patient-1') {
  const service = { getById: vi.fn(getById) };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: PatientsService, useValue: service }] });
  const route = { paramMap: convertToParamMap(id ? { id } : {}) } as ActivatedRouteSnapshot;
  const result = TestBed.runInInjectionContext(() =>
    patientRecordResolver(route, {} as RouterStateSnapshot),
  ) as Observable<PatientWithUser | RedirectCommand>;
  return { service, result: firstValueFrom(result) };
}

describe('patientRecordResolver', () => {
  it('trae la ficha del paciente de la URL', async () => {
    const record = { userId: 'u-1' } as PatientWithUser;
    const { service, result } = resolve(() => of(record));

    expect(await result).toBe(record);
    expect(service.getById).toHaveBeenCalledWith('patient-1');
  });

  it('si no existe (o no se puede ver), vuelve a la lista de pacientes', async () => {
    const { result } = resolve(() => throwError(() => new Error('404')));

    const redirect = (await result) as RedirectCommand;
    expect(redirect).toBeInstanceOf(RedirectCommand);
    expect(TestBed.inject(Router).serializeUrl(redirect.redirectTo as never)).toBe('/dashboard/pacientes');
  });

  it('sin id en la URL pide uno vacío (y la API lo rechaza)', async () => {
    const { service } = resolve(() => throwError(() => new Error('400')), null);

    expect(service.getById).toHaveBeenCalledWith('');
  });
});
