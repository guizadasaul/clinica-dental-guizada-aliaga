import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { WeekBarsComponent } from './week-bars';
import { buildWeek } from '../../utils/day-summary';
import type { Week } from '../../utils/day-summary';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
} from '../../../appointments/models/appointment.model';

/** Miércoles 23 de diciembre de 2026, a las 10:10 en Bolivia. */
const DATE = '2026-12-23';
const NOW = Date.parse('2026-12-23T10:10:00-04:00');

function appt(id: string, date: string, time = '09:00'): AppointmentAgendaItem {
  return {
    id,
    appointmentDatetime: `${date}T${time}:00-04:00`,
    status: 'confirmed',
    patientId: `p-${id}`,
    patientFirstName: 'Ana',
    patientLastNamePaternal: 'Pérez',
    patientPhone: null,
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doc-1',
    doctorName: null,
    doctorColor: null,
    durationMinutes: 30,
    source: 'doctor',
    treatmentId: null,
    treatmentName: null,
    notes: null,
    cancelledAt: null,
  };
}

/** Atiende de lunes a sábado; el domingo no. */
const SCHEDULE: DoctorScheduleBlock[] = [1, 2, 3, 4, 5, 6].map((weekday) => ({
  weekday,
  start: '08:30',
  end: '12:30',
}));

/** Hoy 2, jueves 4, viernes 1, sábado 0 (atiende), domingo 0 (no atiende). */
function sampleWeek(): Week {
  return buildWeek({
    date: DATE,
    schedule: SCHEDULE,
    now: NOW,
    appointments: [
      appt('a', '2026-12-23', '09:00'),
      appt('b', '2026-12-23', '11:00'),
      appt('c', '2026-12-24', '09:00'),
      appt('d', '2026-12-24', '09:30'),
      appt('e', '2026-12-24', '10:00'),
      appt('f', '2026-12-24', '10:30'),
      appt('g', '2026-12-25', '09:00'),
    ],
  });
}

function setup(week: Week | null) {
  TestBed.configureTestingModule({
    imports: [WeekBarsComponent],
    providers: [provideRouter([])],
  });
  const fixture = TestBed.createComponent(WeekBarsComponent);
  fixture.componentRef.setInput('week', week);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return {
    fixture,
    root,
    links: () => [...root.querySelectorAll<HTMLAnchorElement>('a.week__day')],
  };
}

describe('WeekBarsComponent', () => {
  it('es una lista con nombre y siete enlaces a la agenda de cada día', () => {
    const { root, links } = setup(sampleWeek());

    const list = root.querySelector('ul.week');
    expect(list?.getAttribute('aria-label')).toBe('Citas de tus próximos 7 días');
    expect(links().map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/agenda?dia=2026-12-23',
      '/dashboard/agenda?dia=2026-12-24',
      '/dashboard/agenda?dia=2026-12-25',
      '/dashboard/agenda?dia=2026-12-26',
      '/dashboard/agenda?dia=2026-12-27',
      '/dashboard/agenda?dia=2026-12-28',
      '/dashboard/agenda?dia=2026-12-29',
    ]);
  });

  it('cada enlace se nombra con el día y sus citas, y muestra el rótulo corto', () => {
    const { links } = setup(sampleWeek());

    expect(links().map((a) => a.getAttribute('aria-label'))).toEqual([
      'Hoy, miércoles 23: 2 citas',
      'Jueves 24: 4 citas',
      'Viernes 25: 1 cita',
      'Sábado 26: sin citas',
      'Domingo 27: no atiendes',
      'Lunes 28: sin citas',
      'Martes 29: sin citas',
    ]);
    expect(links().map((a) => a.querySelector('.week__label')?.textContent?.trim())).toEqual([
      'Hoy',
      'Jue 24',
      'Vie 25',
      'Sáb 26',
      'Dom 27',
      'Lun 28',
      'Mar 29',
    ]);
  });

  it('resalta solo el día de hoy', () => {
    const { links } = setup(sampleWeek());

    expect(links().map((a) => a.classList.contains('week__day--today'))).toEqual([
      true,
      false,
      false,
      false,
      false,
      false,
      false,
    ]);
    expect(links()[0].getAttribute('aria-current')).toBe('date');
    expect(links()[1].hasAttribute('aria-current')).toBe(false);
  });

  it('el día que atiende sin citas lleva un cero; el que no atiende, una raya', () => {
    const { links } = setup(sampleWeek());
    const [, , , saturday, sunday] = links();

    expect(saturday.querySelector('.week__count')?.textContent?.trim()).toBe('0');
    expect(saturday.classList.contains('week__day--zero')).toBe(true);
    expect(saturday.classList.contains('week__day--off')).toBe(false);
    expect(sunday.querySelector('.week__count')?.textContent?.trim()).toBe('—');
    expect(sunday.classList.contains('week__day--off')).toBe(true);
  });

  it('la barra más alta es la del día con más citas', () => {
    const { links } = setup(sampleWeek());
    const ratios = links().map((a) =>
      a.querySelector<HTMLElement>('.week__bar')?.style.getPropertyValue('--ratio'),
    );

    // La escala es el día con más citas (4): hoy 2 de 4, jueves 4 de 4, viernes 1 de 4.
    expect(ratios.slice(0, 4)).toEqual(['0.5', '1', '0.25', '0']);
  });

  it('con citas en la semana no muestra el aviso de semana vacía', () => {
    const { root } = setup(sampleWeek());

    expect(root.querySelector('.week__empty')).toBeNull();
  });

  it('sin citas en los 7 días conserva las barras y ofrece abrir la agenda', () => {
    const { root, links } = setup(
      buildWeek({ date: DATE, schedule: SCHEDULE, now: NOW, appointments: [] }),
    );

    expect(links()).toHaveLength(7);
    expect(root.querySelector('.week__empty')?.textContent).toContain(
      'No tienes citas en los próximos 7 días.',
    );
    const open = root.querySelector<HTMLAnchorElement>('.week__link');
    expect(open?.textContent?.trim()).toBe('Abrir la agenda');
    expect(open?.getAttribute('href')).toBe('/dashboard/agenda');
  });

  it('mientras carga muestra siete barras grises y ningún enlace', () => {
    const { root, links } = setup(null);

    const list = root.querySelector('ul.week--loading');
    expect(list?.getAttribute('aria-busy')).toBe('true');
    expect(list?.getAttribute('aria-label')).toBe('Cargando tus próximos 7 días');
    expect(root.querySelectorAll('.week__bar--skeleton')).toHaveLength(7);
    expect(links()).toHaveLength(0);
  });
});
