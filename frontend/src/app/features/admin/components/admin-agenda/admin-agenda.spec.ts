import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError, type Observable } from 'rxjs';
import { AdminAgendaComponent } from './admin-agenda';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AdminDoctorSummary } from '../../models/admin-doctor.model';
import { doctorSummary } from '../../testing/admin-doctor.fixtures';

const DOCTORS = [
  doctorSummary(),
  doctorSummary({ id: 'doctor-2', displayName: 'Dra. Ana Rojas', registrationStatus: 'pending' }),
];

async function setup(options: { doctor?: string; doctors?: Observable<AdminDoctorSummary[]> } = {}) {
  const appointments = {
    getAgenda: vi.fn().mockReturnValue(of([])),
    getMySchedule: vi.fn().mockReturnValue(of([])),
    getTimeBlocks: vi.fn().mockReturnValue(of([])),
  };
  TestBed.configureTestingModule({
    imports: [AdminAgendaComponent],
    providers: [
      provideRouter([]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AdminDoctorsService, useValue: { getAll: () => options.doctors ?? of(DOCTORS) } },
      { provide: AppointmentsService, useValue: appointments },
      { provide: AuthService, useValue: { currentUser: signal({ id: 'admin-1', role: 'admin' }) } },
    ],
  });
  const fixture = TestBed.createComponent(AdminAgendaComponent);
  fixture.componentRef.setInput('doctor', options.doctor);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, root, appointments, select: root.querySelector<HTMLSelectElement>('.admin-agenda__doctor')! };
}

describe('AdminAgendaComponent', () => {
  it('abre con la agenda de la clínica entera', async () => {
    const { root, select, appointments } = await setup();

    expect(root.querySelector('h1')?.textContent).toContain('Agenda');
    expect(select.value).toBe('');
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'Todos los doctores',
      'Dr. Juan Pérez',
      'Dra. Ana Rojas (pendiente de registro)',
    ]);
    expect(appointments.getAgenda).toHaveBeenCalledWith(expect.objectContaining({ scope: 'all' }));
  });

  it('con ?doctor= muestra la de ese doctor', async () => {
    const { select, appointments } = await setup({ doctor: 'doctor-1' });

    expect(select.value).toBe('doctor-1');
    expect(appointments.getAgenda).toHaveBeenCalledWith(expect.objectContaining({ doctorId: 'doctor-1' }));
  });

  it('elegir un doctor lo deja en la URL y conserva el día', async () => {
    const { select } = await setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    select.value = 'doctor-1';
    select.dispatchEvent(new Event('change'));
    select.value = '';
    select.dispatchEvent(new Event('change'));

    const extras = { queryParamsHandling: 'merge', replaceUrl: true };
    expect(navigate).toHaveBeenCalledWith([], { queryParams: { doctor: 'doctor-1' }, ...extras });
    expect(navigate).toHaveBeenLastCalledWith([], { queryParams: { doctor: null }, ...extras });
  });

  it('si la lista de doctores no carga, la agenda se ve igual', async () => {
    const { select, root } = await setup({ doctors: throwError(() => new Error('500')) });

    expect(select.options).toHaveLength(1);
    expect(root.querySelector('app-doctor-agenda')).not.toBeNull();
  });
});
