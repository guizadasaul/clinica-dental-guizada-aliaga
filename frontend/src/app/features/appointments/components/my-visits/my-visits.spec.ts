import { TestBed } from '@angular/core/testing';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { MyVisitsComponent } from './my-visits';
import { AppointmentsService } from '../../services/appointments.service';
import type { PatientAppointment } from '../../models/appointment.model';

function cita(id: string, iso: string, extra: Partial<PatientAppointment> = {}): PatientAppointment {
  return {
    id,
    appointmentDatetime: iso,
    durationMinutes: 45,
    doctorName: 'Dra. Lucía Mamani',
    doctorWhatsapp: null,
    treatmentName: 'Restauración con resina',
    status: 'confirmed',
    ...extra,
  };
}

function setup(
  upcoming: Observable<PatientAppointment[]> = of([]),
  past: Observable<PatientAppointment[]> = of([]),
) {
  TestBed.configureTestingModule({
    imports: [MyVisitsComponent],
    providers: [
      {
        provide: AppointmentsService,
        useValue: { getMyUpcoming: () => upcoming, getMyPast: () => past },
      },
    ],
  });
  const fixture = TestBed.createComponent(MyVisitsComponent);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

describe('MyVisitsComponent (CLI-210, reestilo CLI-216)', () => {
  it('mientras carga lo dice', () => {
    expect(setup(NEVER).textContent).toContain('Cargando tus citas...');
  });

  it('agrupa las visitas pasadas por mes, de la más reciente a la más antigua', () => {
    const root = setup(
      of([]),
      of([
        cita('c', '2026-09-16T14:30:00.000Z'),
        cita('b', '2026-09-02T19:00:00.000Z', { treatmentName: null, doctorName: null }),
        cita('a', '2026-08-18T15:00:00.000Z', { status: 'attended' }),
      ]),
    );
    const months = [...root.querySelectorAll('.visits__month')].map((m) => m.textContent?.trim());
    const history = root.querySelectorAll('.visits__section')[1].querySelectorAll('.visit');

    expect(months).toEqual(['Septiembre de 2026', 'Agosto de 2026']);
    expect(history).toHaveLength(3);
    expect(history[0].querySelector('.visit__time')?.textContent).toContain('10:30');
    expect(history[0].querySelector('.visit__date')?.textContent).toBe('Miércoles, 16 de septiembre');
    expect(history[0].querySelector('.visit__meta')?.textContent).toContain('Restauración con resina · Dra. Lucía Mamani');
    // Sin tratamiento se muestra como consulta; sin doctor, no se inventa uno.
    expect(history[1].querySelector('.visit__meta')?.textContent?.trim()).toBe('Consulta odontológica');
    // Las asistidas no llevan marca: solo las "No asistió".
    expect(history[0].querySelector('.visit__badge')).toBeNull();
  });

  it('solo las "No asistió" llevan una marca', () => {
    const root = setup(
      of([]),
      of([
        cita('b', '2026-09-16T14:30:00.000Z', { status: 'no_show' }),
        cita('a', '2025-03-14T14:00:00.000Z'),
      ]),
    );
    const history = root.querySelectorAll('.visit');

    expect(history[0].classList).toContain('visit--missed');
    expect(history[0].querySelector('.visit__badge--missed')?.textContent).toContain('No asististe');
    expect(history[1].querySelector('.visit__badge')).toBeNull();
  });

  it('muestra las próximas citas como tarjetas de cita (CLI-267)', () => {
    const root = setup(
      of([cita('n', '2026-10-09T14:30:00.000Z', { treatmentName: 'Limpieza dental' }), cita('m', '2026-10-21T20:00:00.000Z')]),
    );
    const tickets = root.querySelectorAll('app-appointment-ticket');

    expect(tickets).toHaveLength(2);
    expect(tickets[0].querySelector('.ticket__day')?.textContent).toBe('9');
    expect(tickets[0].querySelector('.ticket__weekday')?.textContent).toBe('Viernes');
    expect(tickets[0].querySelector('.ticket__time')?.textContent).toBe('10:30 – 11:15');
    expect(tickets[0].querySelector('.ticket__title')?.textContent).toBe('Limpieza dental');
    expect(tickets[1].querySelector('.ticket__title')?.textContent).toBe('Restauración con resina');
  });

  it('cada visita del historial lleva su hoja de calendario', () => {
    const root = setup(of([]), of([cita('a', '2026-09-16T14:30:00.000Z')]));
    const leaf = root.querySelector('.visit__leaf')!;

    expect(leaf.querySelector('.visit__leaf-day')?.textContent).toBe('16');
    expect(leaf.querySelector('.visit__leaf-weekday')?.textContent).toBe('Mié');
  });

  describe('a quién le escribe', () => {
    const LUCIA = { doctorName: 'Dra. Lucía Mamani', doctorWhatsapp: '+59167402602' };
    const PAVEL = { doctorName: 'Dr. Pavel Aliaga', doctorWhatsapp: '+59157729544' };
    const requestLink = (root: HTMLElement) => root.querySelector<HTMLAnchorElement>('.visits__request')!;
    const number = (link: HTMLAnchorElement) => new URL(link.href).pathname.slice(1);
    const message = (link: HTMLAnchorElement) => new URL(link.href).searchParams.get('text');

    it('"Cambiar o cancelar" de cada cita va al doctor de esa cita', () => {
      const root = setup(
        of([cita('a-1', '2027-01-05T14:00:00.000Z', LUCIA), cita('a-2', '2027-01-07T15:00:00.000Z', PAVEL)]),
      );

      const [first, second] = [...root.querySelectorAll<HTMLAnchorElement>('.appt-actions__btn')].filter((a) =>
        a.textContent?.includes('Cambiar o cancelar'),
      );
      expect(number(first)).toBe('59167402602');
      expect(message(first)).toBe('Hola. Quiero cambiar o cancelar mi cita del martes, 5 de enero a las 10:00.');
      expect(number(second)).toBe('59157729544');
      expect(message(second)).toBe('Hola. Quiero cambiar o cancelar mi cita del jueves, 7 de enero a las 11:00.');
    });

    it('"Pedir cita" va al doctor de su próxima cita', () => {
      const root = setup(of([cita('a-1', '2027-01-05T14:00:00.000Z', LUCIA)]), of([cita('a-0', '2026-11-05T14:00:00.000Z', PAVEL)]));

      expect(number(requestLink(root))).toBe('59167402602');
      expect(message(requestLink(root))).toBe('Hola. Quiero pedir una cita.');
    });

    it('sin próximas citas, "Pedir cita" va al doctor de su última visita y el texto lo nombra', () => {
      const root = setup(of([]), of([cita('a-0', '2026-11-05T14:00:00.000Z', PAVEL)]));

      expect(number(requestLink(root))).toBe('59157729544');
      expect(root.querySelector('.visits__none')?.textContent).toBe(
        'No tienes citas programadas. Pídela con el botón "Pedir cita" y Dr. Pavel Aliaga te da el horario.',
      );
    });

    it('si su doctor no tiene número, o todavía no tiene doctor, va a la clínica', () => {
      const withDoctor = setup(of([]), of([cita('a-0', '2026-11-05T14:00:00.000Z')]));
      expect(number(requestLink(withDoctor))).toBe('59157744250');
      expect(message(requestLink(withDoctor))).toBe('Hola. Quiero pedir una cita con Dra. Lucía Mamani.');
      expect(withDoctor.querySelector('.visits__none')?.textContent).toContain('la clínica te da el horario');
      TestBed.resetTestingModule();

      const nobody = setup();
      expect(number(requestLink(nobody))).toBe('59157744250');
      expect(message(requestLink(nobody))).toBe('Hola. Quiero pedir una cita.');
      expect(nobody.querySelector('.visits__none')?.textContent).toContain('la clínica te da el horario');
    });
  });

  it('sin citas ni visitas muestra los estados vacíos', () => {
    const root = setup();

    expect(root.textContent).toContain('No tienes citas programadas');
    expect(root.textContent).toContain('Todavía no tienes visitas registradas');
  });

  it('si falla la carga, muestra los estados vacíos en vez de quedarse cargando', () => {
    const root = setup(
      throwError(() => new Error('500')),
      throwError(() => new Error('500')),
    );

    expect(root.textContent).not.toContain('Cargando');
    expect(root.textContent).toContain('Todavía no tienes visitas registradas');
  });
});
