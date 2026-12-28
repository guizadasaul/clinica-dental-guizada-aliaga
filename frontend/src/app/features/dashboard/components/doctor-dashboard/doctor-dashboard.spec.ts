import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Location, NgTemplateOutlet } from '@angular/common';
import { provideRouter, Router, RouterLink } from '@angular/router';
import { NEVER, Observable, Subject, of, throwError } from 'rxjs';
import { DoctorDashboardComponent } from './doctor-dashboard';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientsService } from '../../../patients/services/patients.service';
import type { PatientBrief } from '../../../patients/models/patient-brief.model';
import { FinancesService } from '../../../finances/services/finances.service';
import type { PatientBalance } from '../../../finances/models/finance.model';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../../appointments/models/appointment.model';
import { ToastService } from '../../../../shared/services/toast.service';
import { ViewportService } from '../../../../shared/services/viewport.service';
import type { DayBand, DayBandAppointment } from '../../utils/day-band';
import type { Week } from '../../utils/day-summary';
import type { PanelLoadState } from '../day-patient-panel/day-patient-panel';

// La franja, el panel, la semana y la hoja tienen su propio spec: aquí se
// prueba qué les pasa el Inicio y qué hace con lo que avisan.
@Component({ selector: 'app-day-band', standalone: true, template: '' })
class DayBandStub {
  readonly band = input<DayBand | null>(null);
  readonly selectedId = input<string | null>(null);
  readonly picked = output<string>();
  readonly measured = output<number>();
}

@Component({ selector: 'app-day-patient-panel', standalone: true, template: '' })
class PanelStub {
  readonly appointment = input<DayBandAppointment | null>(null);
  readonly item = input<AppointmentAgendaItem | null>(null);
  readonly brief = input<PatientBrief | null>(null);
  readonly briefState = input<PanelLoadState>('ready');
  readonly briefsBusy = input(false);
  readonly owed = input<number | null>(null);
  readonly treatedToday = input<boolean | null>(null);
  readonly balanceState = input<PanelLoadState>('ready');
  readonly retryBriefs = output<void>();
  readonly moreOptions = output<string>();
}

@Component({ selector: 'app-week-bars', standalone: true, template: '' })
class WeekStub {
  readonly week = input<Week | null>(null);
}

@Component({ selector: 'app-appointment-detail-dialog', standalone: true, template: 'detalle' })
class DetailDialogStub {
  readonly appointment = input<AppointmentAgendaItem | null>(null);
  readonly registerTreatment = output<string>();
  readonly reschedule = output<AppointmentAgendaItem>();
  readonly cancelled = output<void>();
  readonly attendanceChanged = output<AppointmentAgendaItem>();
  readonly linked = output<AppointmentAgendaItem>();
  readonly closed = output<void>();
}

/** Miércoles 23 de diciembre de 2026, el día de la maqueta. */
const TODAY = '2026-12-23';
const TOMORROW = '2026-12-24';

function at(time: string, date = TODAY): Date {
  return new Date(`${date}T${time}:00-04:00`);
}

function appt(
  id: string,
  time: string,
  patient: [id: string | null, first: string, last: string],
  overrides: Partial<AppointmentAgendaItem> = {},
  date = TODAY,
): AppointmentAgendaItem {
  const [patientId, first, last] = patient;
  return {
    id,
    appointmentDatetime: at(time, date).toISOString(),
    status: 'confirmed',
    patientId,
    patientFirstName: patientId === null ? null : first,
    patientLastNamePaternal: patientId === null ? null : last,
    patientPhone: null,
    patientEmail: null,
    guestFirstName: patientId === null ? first : null,
    guestLastNamePaternal: patientId === null ? last : null,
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
    ...overrides,
  };
}

/** Las cinco citas de la maqueta. */
const DAY: AppointmentAgendaItem[] = [
  appt('a1', '09:00', ['p1', 'José Miguel', 'Ramos']),
  appt('a2', '09:30', ['p2', 'Wilson', 'Choque']),
  appt('a3', '10:00', ['p3', 'Luis Fernando', 'Villca']),
  appt('a4', '10:30', ['p4', 'Carlos Alberto', 'Mendoza']),
  appt('a5', '11:00', ['p5', 'Valeria', 'Soria']),
];

/** La respuesta de 7 días: hoy, una cancelada de hoy y dos citas de mañana. */
const WEEK: AppointmentAgendaItem[] = [
  ...DAY,
  appt('cancelada', '12:00', ['p8', 'Mario', 'Rojas'], { status: 'cancelled' }),
  appt('m1', '08:30', ['p6', 'Rosa', 'Quispe'], {}, TOMORROW),
  appt('m2', '09:00', ['p7', 'Juan', 'Flores'], {}, TOMORROW),
];

/** Lunes a viernes de 08:30 a 12:30. */
const SCHEDULE: DoctorScheduleBlock[] = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  start: '08:30',
  end: '12:30',
}));

function balance(patientId: string, amount: number, lastTreatmentAt: string | null = null) {
  return { patientId, balance: amount, lastTreatmentAt } as Partial<PatientBalance>;
}

const BALANCES = [
  // A José Miguel ya se le registró un tratamiento hoy.
  balance('p1', 1170, at('09:20').toISOString()),
  balance('p3', 0, at('10:00', '2026-10-06').toISOString()),
  balance('p5', 7000),
  // Debe, pero no viene hoy: solo cuenta en el total por cobrar.
  balance('p9', 500),
];

function brief(patientId: string, dentalExamsCount = 1): PatientBrief {
  return {
    patientId,
    hasMedicalHistory: true,
    conditions: [],
    otherDiseases: null,
    anesthesiaReactions: false,
    medications: [],
    pregnant: false,
    dentalExamsCount,
    lastVisit: null,
  };
}

const BRIEFS = [brief('p1'), brief('p2', 0), brief('p3'), brief('p4'), brief('p5')];

const fails = () => throwError(() => new Error('500'));

interface Options {
  cita?: string;
  ver?: string;
  displayName?: string | null;
  mobile?: boolean;
  agenda?: Observable<AppointmentAgendaItem[]>;
  schedule?: Observable<DoctorScheduleBlock[]>;
  timeBlocks?: Observable<TimeBlock[]>;
  balances?: Observable<Partial<PatientBalance>[]>;
  briefs?: Observable<PatientBrief[]>;
}

function setup(options: Options = {}) {
  const appointments = {
    getAgenda: vi.fn().mockReturnValue(options.agenda ?? of(WEEK)),
    getMySchedule: vi.fn().mockReturnValue(options.schedule ?? of(SCHEDULE)),
    getTimeBlocks: vi.fn().mockReturnValue(options.timeBlocks ?? of([])),
  };
  const patients = {
    getAll: vi.fn().mockReturnValue(of([])),
    getBriefs: vi.fn().mockReturnValue(options.briefs ?? of(BRIEFS)),
  };
  const finances = { listPatients: vi.fn().mockReturnValue(options.balances ?? of(BALANCES)) };
  const displayName = options.displayName === undefined ? 'Dr. Ariel Guizada' : options.displayName;
  TestBed.configureTestingModule({
    imports: [DoctorDashboardComponent],
    providers: [
      provideRouter([]),
      { provide: AppointmentsService, useValue: appointments },
      { provide: PatientsService, useValue: patients },
      { provide: FinancesService, useValue: finances },
      {
        provide: AuthService,
        useValue: { currentUser: signal({ id: 'doc-1', displayName, photoURL: null }) },
      },
      { provide: ViewportService, useValue: { isMobile: signal(options.mobile ?? false) } },
    ],
  });
  TestBed.overrideComponent(DoctorDashboardComponent, {
    set: {
      imports: [NgTemplateOutlet, RouterLink, DayBandStub, PanelStub, WeekStub, DetailDialogStub],
    },
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(DoctorDashboardComponent);
  if (options.cita) {
    fixture.componentRef.setInput('cita', options.cita);
  }
  if (options.ver) {
    fixture.componentRef.setInput('ver', options.ver);
  }
  const root = fixture.nativeElement as HTMLElement;
  const stub = <T>(type: new () => T): T | null =>
    (fixture.debugElement.query(By.directive(type))?.componentInstance as T | undefined) ?? null;
  return {
    fixture,
    root,
    appointments,
    patients,
    finances,
    navigate,
    band: () => stub(DayBandStub),
    panel: () => stub(PanelStub),
    week: () => stub(WeekStub),
    dialog: () => stub(DetailDialogStub),
  };
}

type Screen = ReturnType<typeof setup>;

async function render(screen: Screen): Promise<void> {
  screen.fixture.detectChanges();
  await screen.fixture.whenStable();
  screen.fixture.detectChanges();
}

async function open(options: Options = {}): Promise<Screen> {
  const screen = setup(options);
  await render(screen);
  return screen;
}

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

function texts(root: HTMLElement, selector: string): string[] {
  return [...root.querySelectorAll(selector)].map((element) => clean(element.textContent));
}

function button(root: HTMLElement, selector: string): HTMLButtonElement {
  return root.querySelector<HTMLButtonElement>(selector)!;
}

/** La pestaña vuelve al frente (o pasa al fondo). */
function setVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
}

describe('DoctorDashboardComponent', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(at('10:10'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(document, 'visibilityState');
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  });

  describe('lo que pide al entrar', () => {
    it('no pide nada hasta que la pantalla arranca', () => {
      const { appointments, finances } = setup();

      expect(appointments.getAgenda).not.toHaveBeenCalled();
      expect(finances.listPatients).not.toHaveBeenCalled();
    });

    it('pide la agenda de 7 días sin filtrar por estado, el horario, los bloqueos de hoy y los saldos', async () => {
      const { appointments, finances } = await open();

      expect(appointments.getAgenda).toHaveBeenCalledTimes(1);
      expect(appointments.getAgenda).toHaveBeenCalledWith({ from: TODAY, to: '2026-12-30' });
      expect(appointments.getMySchedule).toHaveBeenCalledTimes(1);
      expect(appointments.getTimeBlocks).toHaveBeenCalledWith(TODAY, TOMORROW);
      expect(finances.listPatients).toHaveBeenCalledTimes(1);
    });

    it('ya no pide "mis pacientes"', async () => {
      const { patients } = await open();

      expect(patients.getAll).not.toHaveBeenCalled();
    });

    it('pide las fichas de los pacientes de hoy, cada uno una vez y sin los invitados', async () => {
      const agenda = [
        ...WEEK,
        appt('a6', '11:30', ['p1', 'José Miguel', 'Ramos']),
        appt('a7', '12:00', [null, 'Marta', 'Rojas']),
      ];
      const { patients } = await open({ agenda: of(agenda) });

      expect(patients.getBriefs).toHaveBeenCalledTimes(1);
      // Ni la cancelada (p8) ni las de mañana (p6, p7).
      expect(patients.getBriefs).toHaveBeenCalledWith(['p1', 'p2', 'p3', 'p4', 'p5']);
    });

    it('sin pacientes con ficha hoy no pide fichas', async () => {
      const tomorrowOnly = WEEK.filter((a) => a.id.startsWith('m'));
      const { patients, root } = await open({ agenda: of(tomorrowOnly) });

      expect(patients.getBriefs).not.toHaveBeenCalled();
      // Y la lista no se queda esperando.
      expect(root.querySelector('.resolve__skeleton')).toBeNull();
    });

    it('con más de 50 pacientes pide las fichas en lotes de 50, y el 51 también tiene la suya', async () => {
      const many = Array.from({ length: 60 }, (_, i) =>
        appt(`x${i}`, '09:00', [`px${i}`, 'Ana', 'Pérez']),
      );
      const screen = setup({ agenda: of(many), ver: 'x55' });
      screen.patients.getBriefs.mockImplementation((ids: string[]) => of(ids.map((id) => brief(id))));
      await render(screen);

      const calls = screen.patients.getBriefs.mock.calls as [string[]][];
      expect(calls.map(([ids]) => ids.length)).toEqual([50, 10]);
      // Entre los dos lotes van los 60, cada uno una vez.
      expect(new Set(calls.flatMap(([ids]) => ids)).size).toBe(60);
      expect(screen.panel()!.brief()?.patientId).toBe('px55');
      expect(screen.panel()!.briefState()).toBe('ready');
    });

    it('si falla un lote, las fichas cuentan como no cargadas, aunque otro lote haya llegado', async () => {
      const many = Array.from({ length: 60 }, (_, i) =>
        appt(`x${i}`, '09:00', [`px${i}`, 'Ana', 'Pérez']),
      );
      const screen = setup({ agenda: of(many) });
      screen.patients.getBriefs
        .mockReturnValueOnce(of([brief('px0')]))
        .mockReturnValueOnce(fails());
      await render(screen);

      expect(screen.panel()!.briefState()).toBe('error');
    });
  });

  describe('saludo', () => {
    it('va en una fila chica con la fecha de Bolivia', async () => {
      const { root } = await open();

      expect(clean(root.querySelector('.home__hello')?.textContent)).toBe(
        'Buenos días, Dr. Ariel · miércoles 23 de diciembre',
      );
    });

    it('una doctora con "Dra." en su nombre público no ve "Dr. Dra."', async () => {
      const { root } = await open({ displayName: 'Dra. María López' });

      expect(clean(root.querySelector('.home__hello')?.textContent)).toContain(', Dra. María ·');
    });

    it('sin nombre cargado saluda como "Doctor"', async () => {
      const { root } = await open({ displayName: null });

      expect(clean(root.querySelector('.home__hello')?.textContent)).toContain(', Doctor ·');
    });

    it.each([
      ['09:00', 'Buenos días'],
      ['12:00', 'Buenas tardes'],
      ['18:59', 'Buenas tardes'],
      ['21:00', 'Buenas noches'],
    ])('a las %s de Bolivia saluda con "%s"', async (time, greeting) => {
      vi.setSystemTime(at(time));
      const { root } = await open();

      expect(clean(root.querySelector('.home__hello')?.textContent)).toContain(`${greeting}, `);
      expect(clean(root.querySelector('.home__hello')?.textContent)).toContain(
        'miércoles 23 de diciembre',
      );
    });
  });

  describe('titular', () => {
    it('el h1 dice cómo va el día, con la segunda frase aparte', async () => {
      const { root } = await open();
      const title = root.querySelector('h1')!;

      expect(clean(title.textContent)).toBe('Vas en la tercera de cinco. Terminas a las 11:30.');
      expect(clean(title.querySelector('.home__title-rest')?.textContent)).toBe(
        'Terminas a las 11:30.',
      );
      expect(root.querySelectorAll('h1')).toHaveLength(1);
    });

    it('sin horario cargado en ningún día ofrece cargarlo en Mi perfil', async () => {
      const { root } = await open({ agenda: of([]), schedule: of([]) });
      const link = root.querySelector<HTMLAnchorElement>('.home__head .home__link')!;

      expect(clean(root.querySelector('h1')?.textContent)).toBe(
        'Todavía no cargaste tu horario de atención.',
      );
      expect(clean(link.textContent)).toBe('Cargar mi horario');
      // Mi perfil abre la fila del horario.
      expect(link.getAttribute('href')).toBe('/dashboard/perfil?editar=horario');
    });

    it('con el horario de hoy bloqueado entero no dice "Atiendes de…"', async () => {
      const blocked: TimeBlock[] = [
        {
          id: 'tb',
          doctorId: 'doc-1',
          startsAt: at('00:00').toISOString(),
          endsAt: at('23:59').toISOString(),
          reason: 'Curso',
        },
      ];
      const tomorrowOnly = WEEK.filter((a) => a.id.startsWith('m'));
      const screen = await open({ agenda: of(tomorrowOnly), timeBlocks: of(blocked) });

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe(
        'Hoy no tienes citas. Tu horario de hoy está bloqueado.',
      );
      expect(screen.band()!.band()!.bookable).toBe(false);
    });

    it('con parte del horario bloqueado dice solo lo que queda', async () => {
      const blocked: TimeBlock[] = [
        {
          id: 'tb',
          doctorId: 'doc-1',
          startsAt: at('08:30').toISOString(),
          endsAt: at('10:30').toISOString(),
          reason: 'Curso',
        },
      ];
      const tomorrowOnly = WEEK.filter((a) => a.id.startsWith('m'));
      const screen = await open({ agenda: of(tomorrowOnly), timeBlocks: of(blocked) });

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe(
        'Hoy no tienes citas. Atiendes de 10:30 a 12:30.',
      );
    });
  });

  describe('mientras carga', () => {
    it('muestra la forma de cada pieza en gris y nunca dice que no hay citas', async () => {
      const screen = await open({ agenda: NEVER });
      const title = screen.root.querySelector('h1')!;

      expect(title.getAttribute('aria-busy')).toBe('true');
      expect(clean(title.textContent)).toBe('Tu jornada de hoy');
      expect(title.querySelectorAll('.home__title-bar')).toHaveLength(2);
      expect(screen.band()?.band()).toBeNull();
      expect(screen.panel()?.appointment()).toBeNull();
      expect(screen.week()?.week()).toBeNull();
      expect(screen.root.querySelectorAll('.resolve__skeleton')).toHaveLength(2);
      expect(screen.root.textContent).not.toContain('no tienes citas');
      expect(screen.root.textContent).not.toContain('Nada pendiente');
      // El saludo no espera a nada.
      expect(screen.root.textContent).toContain('Buenos días, Dr. Ariel');
    });

    it('con la agenda lista sigue en gris hasta saber el horario', async () => {
      const screen = await open({ schedule: NEVER });

      expect(screen.band()?.band()).toBeNull();
      expect(screen.root.querySelector('h1')?.getAttribute('aria-busy')).toBe('true');
    });

    it('la lista espera a los saldos y a las fichas para no cambiar de tamaño a medio leer', async () => {
      const balances = await open({ balances: NEVER });
      expect(balances.root.querySelectorAll('.resolve__skeleton')).toHaveLength(2);
      expect(balances.root.querySelector('.receivable')).toBeNull();

      TestBed.resetTestingModule();
      const briefs = await open({ briefs: NEVER });
      expect(briefs.root.querySelectorAll('.resolve__skeleton')).toHaveLength(2);
    });
  });

  describe('la franja', () => {
    it('recibe la jornada de hoy ya calculada y el bloque en curso elegido', async () => {
      const screen = await open();
      const band = screen.band()!.band()!;

      expect(band.ariaLabel).toBe('Tu jornada de hoy, de 08:30 a 12:30: 5 citas');
      expect(band.appointmentIds).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
      expect(band.marker?.label).toBe('10:10');
      expect(screen.band()!.selectedId()).toBe('a3');
    });

    it('las medias horas por fila salen del ancho que mide la franja', async () => {
      const screen = await open();
      expect(screen.band()!.band()!.rows).toHaveLength(1);

      // 330 px: caben 7 medias horas, así que las 8 de la mañana van en 4 + 4.
      screen.band()!.measured.emit(330);
      await render(screen);

      expect(screen.band()!.band()!.rows).toHaveLength(2);
    });

    it('las horas bloqueadas llegan a la franja', async () => {
      const blocked: TimeBlock[] = [
        {
          id: 'tb',
          doctorId: 'doc-1',
          startsAt: at('11:30').toISOString(),
          endsAt: at('12:30').toISOString(),
          reason: 'Curso',
        },
      ];
      const screen = await open({ timeBlocks: of(blocked) });
      const [row] = screen.band()!.band()!.rows;

      expect(row.kind === 'schedule' && row.cells.some((c) => c.kind === 'blocked')).toBe(true);
    });

    it('un día sin citas con horario conserva la franja, sin panel, y la semana va en la columna ancha', async () => {
      const tomorrowOnly = WEEK.filter((a) => a.id.startsWith('m'));
      const screen = await open({ agenda: of(tomorrowOnly) });

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe(
        'Hoy no tienes citas. Atiendes de 08:30 a 12:30.',
      );
      expect(screen.band()!.band()!.bookable).toBe(true);
      expect(screen.panel()).toBeNull();
      expect(screen.root.querySelector('.home__cols--solo')).not.toBeNull();
      expect(screen.root.querySelector('.home__main app-week-bars')).not.toBeNull();
      expect(screen.root.querySelector('.home__side app-week-bars')).toBeNull();
    });

    it('un día que no atiende y sin citas no dibuja franja ni panel', async () => {
      // Solo atiende los jueves.
      const schedule: DoctorScheduleBlock[] = [{ weekday: 4, start: '08:30', end: '12:30' }];
      const screen = await open({ agenda: of([]), schedule: of(schedule) });

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe(
        'Hoy no atiendes. Vuelves mañana a las 08:30.',
      );
      expect(screen.band()).toBeNull();
      expect(screen.panel()).toBeNull();
      expect(screen.week()?.week()?.days).toHaveLength(7);
    });

    it('con citas, el panel va en la columna ancha y la lista antes que la semana', async () => {
      const { root } = await open();
      const side = root.querySelector('.home__side')!;

      expect(root.querySelector('.home__main app-day-patient-panel')).not.toBeNull();
      expect(texts(side as HTMLElement, 'h2')).toEqual([
        'Para resolver hoy',
        'Tus próximos 7 días',
      ]);
      expect(root.querySelector('.home__cols--solo')).toBeNull();
    });
  });

  describe('el bloque elegido', () => {
    it('sigue al reloj mientras el doctor no toque ninguno', async () => {
      const screen = await open();
      expect(screen.panel()!.appointment()?.id).toBe('a3');

      vi.setSystemTime(at('10:31'));
      setVisibility('visible');
      await render(screen);

      expect(screen.band()!.selectedId()).toBe('a4');
      expect(screen.panel()!.appointment()?.stateLabel).toBe('Ahora');
    });

    it('al tocar un bloque queda elegido, se anuncia y va a la URL sin sumar historial', async () => {
      const screen = await open();

      screen.band()!.picked.emit('a5');
      await render(screen);

      expect(screen.band()!.selectedId()).toBe('a5');
      expect(screen.panel()!.appointment()?.name).toBe('Valeria Soria');
      expect(screen.panel()!.item()?.id).toBe('a5');
      expect(clean(screen.root.querySelector('output')?.textContent)).toBe(
        'Elegiste a Valeria Soria, de 11:00 a 11:30. Debe Bs. 7,000.00.',
      );
      expect(screen.navigate).toHaveBeenCalledWith([], {
        queryParams: { ver: 'a5' },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });

    it('desde que elige uno, la selección ya no cambia con el reloj', async () => {
      const screen = await open();
      screen.band()!.picked.emit('a1');
      await render(screen);

      vi.setSystemTime(at('10:31'));
      setVisibility('visible');
      await render(screen);

      expect(screen.band()!.selectedId()).toBe('a1');
    });

    it('la línea que oye el lector de pantalla empieza vacía y no cambia sola', async () => {
      const screen = await open();
      const output = screen.root.querySelector('output')!;

      expect(output.classList.contains('visually-hidden')).toBe(true);
      // Región viva declarada, no solo por el rol implícito de <output>.
      expect(output.getAttribute('aria-live')).toBe('polite');
      expect(output.getAttribute('aria-atomic')).toBe('true');
      expect(clean(output.textContent)).toBe('');

      vi.setSystemTime(at('10:31'));
      setVisibility('visible');
      await render(screen);

      expect(clean(output.textContent)).toBe('');
    });

    it('tocar el que ya estaba elegido no anuncia nada, pero lo deja fijo', async () => {
      const screen = await open();

      screen.band()!.picked.emit('a3');
      await render(screen);

      expect(clean(screen.root.querySelector('output')?.textContent)).toBe('');

      vi.setSystemTime(at('10:31'));
      setVisibility('visible');
      await render(screen);
      expect(screen.band()!.selectedId()).toBe('a3');
    });

    it('con ?ver= en la URL ese bloque queda elegido al recargar, sin anunciarlo ni volver a navegar', async () => {
      const screen = await open({ ver: 'a1' });

      expect(screen.band()!.selectedId()).toBe('a1');
      expect(clean(screen.root.querySelector('output')?.textContent)).toBe('');

      screen.band()!.picked.emit('a1');
      expect(screen.navigate).not.toHaveBeenCalled();
    });

    it('un ?ver= que no es de hoy se ignora', async () => {
      const screen = await open({ ver: 'm1' });

      expect(screen.band()!.selectedId()).toBe('a3');
    });

    it('con la jornada terminada elige el primero con algo pendiente', async () => {
      vi.setSystemTime(at('13:00'));
      const screen = await open();

      // Wilson Choque se fue sin diagnóstico.
      expect(screen.band()!.selectedId()).toBe('a2');
    });

    it('en el celular baja hasta el panel al tocar un bloque', async () => {
      const scroll = vi.fn();
      HTMLElement.prototype.scrollIntoView = scroll;
      const screen = await open({ mobile: true });

      screen.band()!.picked.emit('a5');
      await render(screen);

      expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
      expect(scroll.mock.contexts[0]).toBe(screen.root.querySelector('.home__main'));
    });

    it('con movimiento reducido baja sin animación', async () => {
      const scroll = vi.fn();
      HTMLElement.prototype.scrollIntoView = scroll;
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
      const screen = await open({ mobile: true });

      screen.band()!.picked.emit('a5');
      await render(screen);

      expect(scroll).toHaveBeenCalledWith({ block: 'nearest', behavior: 'instant' });
    });

    it('en escritorio no mueve la página', async () => {
      const scroll = vi.fn();
      HTMLElement.prototype.scrollIntoView = scroll;
      const screen = await open();

      screen.band()!.picked.emit('a5');
      await render(screen);

      expect(scroll).not.toHaveBeenCalled();
    });

    it('si el navegador no sabe desplazarse hasta un elemento, elegir sigue funcionando', async () => {
      const screen = await open({ mobile: true });

      screen.band()!.picked.emit('a5');
      await render(screen);

      expect(screen.band()!.selectedId()).toBe('a5');
    });
  });

  describe('el panel del paciente', () => {
    it('recibe su ficha, su saldo y si hoy ya se le registró algo', async () => {
      const screen = await open();
      const panel = screen.panel()!;

      expect(panel.item()?.id).toBe('a3');
      expect(panel.brief()?.patientId).toBe('p3');
      expect(panel.briefState()).toBe('ready');
      expect(panel.owed()).toBe(0);
      // Su último tratamiento es de octubre.
      expect(panel.treatedToday()).toBe(false);
      expect(panel.balanceState()).toBe('ready');

      screen.band()!.picked.emit('a1');
      await render(screen);

      expect(panel.brief()?.patientId).toBe('p1');
      expect(panel.owed()).toBe(1170);
      expect(panel.treatedToday()).toBe(true);
    });

    it('un paciente que no figura en los saldos está al día y sin nada registrado hoy', async () => {
      const screen = await open({ ver: 'a4' });

      expect(screen.panel()!.owed()).toBe(0);
      expect(screen.panel()!.treatedToday()).toBe(false);
    });

    it('mientras cargan los saldos no se afirma nada del saldo', async () => {
      const screen = await open({ balances: NEVER });
      const panel = screen.panel()!;

      expect(panel.appointment()?.id).toBe('a3');
      expect(panel.balanceState()).toBe('loading');
      expect(panel.owed()).toBeNull();
      expect(panel.treatedToday()).toBeNull();
    });

    it('si los saldos fallan, el panel lo sabe', async () => {
      const screen = await open({ balances: fails() });

      expect(screen.panel()!.balanceState()).toBe('error');
      expect(screen.panel()!.owed()).toBeNull();
    });

    it('mientras cargan las fichas el resto del panel no espera', async () => {
      const screen = await open({ briefs: NEVER });

      expect(screen.panel()!.appointment()?.name).toBe('Luis Fernando Villca');
      expect(screen.panel()!.briefState()).toBe('loading');
      expect(screen.panel()!.brief()).toBeNull();
    });

    it('si las fichas fallan lo sabe, y "Reintentar" las vuelve a pedir', async () => {
      const screen = await open({ briefs: fails() });
      expect(screen.panel()!.briefState()).toBe('error');

      screen.patients.getBriefs.mockReturnValue(of(BRIEFS));
      screen.panel()!.retryBriefs.emit();
      await render(screen);

      expect(screen.patients.getBriefs).toHaveBeenCalledTimes(2);
      expect(screen.panel()!.briefState()).toBe('ready');
      expect(screen.panel()!.brief()?.patientId).toBe('p3');
    });

    it('mientras reintenta las fichas sigue en error, con el panel sabiendo que ya pide', async () => {
      const screen = await open({ briefs: fails() });
      const pending = new Subject<PatientBrief[]>();
      screen.patients.getBriefs.mockReturnValue(pending);
      expect(screen.panel()!.briefsBusy()).toBe(false);

      screen.panel()!.retryBriefs.emit();
      await render(screen);

      // No pasa a "cargando": el "Reintentar" que se tocó no sale de la pantalla.
      expect(screen.panel()!.briefState()).toBe('error');
      expect(screen.panel()!.briefsBusy()).toBe(true);

      screen.panel()!.retryBriefs.emit();
      expect(screen.patients.getBriefs).toHaveBeenCalledTimes(2);

      pending.next(BRIEFS);
      pending.complete();
      await render(screen);

      expect(screen.panel()!.briefState()).toBe('ready');
      expect(screen.panel()!.briefsBusy()).toBe(false);
    });

    it('una respuesta buena sin la ficha del paciente elegido dice que ya no está, no que falló', async () => {
      const screen = await open({ briefs: of([]) });

      expect(screen.panel()!.appointment()?.patientId).toBe('p3');
      expect(screen.panel()!.brief()).toBeNull();
      expect(screen.panel()!.briefState()).toBe('missing');
    });

    it('si después falla una recarga de las fichas, vuelve a "no se pudieron cargar"', async () => {
      const screen = await open({ briefs: of([brief('p1')]) });
      expect(screen.panel()!.briefState()).toBe('missing');
      screen.patients.getBriefs.mockReturnValue(fails());

      vi.setSystemTime(at('10:15'));
      setVisibility('visible');
      await render(screen);

      expect(screen.patients.getBriefs).toHaveBeenCalledTimes(2);
      expect(screen.panel()!.briefState()).toBe('error');
    });

    it('mientras recarga las fichas sin haber fallado, la que falta se ve cargando', async () => {
      const screen = await open({ briefs: of([brief('p1')]) });
      screen.patients.getBriefs.mockReturnValue(NEVER);

      vi.setSystemTime(at('10:15'));
      setVisibility('visible');
      await render(screen);

      expect(screen.panel()!.briefState()).toBe('loading');
    });

    it('un invitado sin ficha no tiene antecedentes ni saldo que buscar', async () => {
      const agenda = [appt('inv', '10:00', [null, 'Marta', 'Rojas'])];
      const screen = await open({ agenda: of(agenda) });

      expect(screen.panel()!.appointment()?.patientId).toBeNull();
      expect(screen.panel()!.brief()).toBeNull();
      expect(screen.panel()!.owed()).toBe(0);
    });
  });

  describe('para resolver hoy', () => {
    const rows = (root: HTMLElement) =>
      [...root.querySelectorAll('.resolve__row')].map((row) => ({
        text: clean(row.querySelector('.resolve__text')?.textContent),
        action: clean(row.querySelector('.resolve__action')?.textContent),
        name: row.querySelector('.resolve__action')?.getAttribute('aria-label') ?? null,
        href: row.querySelector('.resolve__action')?.getAttribute('href') ?? null,
      }));

    it('lista primero al que se fue sin diagnóstico y después a los que deben', async () => {
      const { root } = await open();

      expect(rows(root)).toEqual([
        {
          text: 'Wilson Choque se fue sin diagnóstico.',
          action: 'Registrar',
          name: 'Registrar diagnóstico de Wilson Choque',
          href: '/dashboard/pacientes/p2/diagnostico?modo=registrar',
        },
        {
          text: 'José Miguel Ramos debe Bs. 1,170.00.',
          action: 'Cobrar',
          name: 'Cobrar a José Miguel Ramos',
          href: '/dashboard/finanzas?paciente=p1',
        },
        {
          text: 'Valeria Soria viene a las 11:00 y debe Bs. 7,000.00.',
          action: 'Cobrar',
          name: 'Cobrar a Valeria Soria',
          href: '/dashboard/finanzas?paciente=p5',
        },
      ]);
      expect(clean(root.querySelector('.resolve__name')?.textContent)).toBe('Wilson Choque');
    });

    it('la fila fija dice lo que se debe en la clínica entera y lleva a Finanzas', async () => {
      const { root } = await open();
      const fixed = root.querySelector<HTMLAnchorElement>('.receivable')!;

      expect(clean(fixed.querySelector('.receivable__label')?.textContent)).toBe(
        'Por cobrar · 3 pacientes',
      );
      expect(clean(fixed.querySelector('.receivable__amount')?.textContent)).toBe('Bs. 8,670.00');
      expect(fixed.getAttribute('href')).toBe('/dashboard/finanzas');
    });

    it('sin nada pendiente lo dice, con la fila fija debajo', async () => {
      const { root } = await open({
        balances: of([]),
        briefs: of(BRIEFS.map((b) => brief(b.patientId))),
      });

      expect(rows(root)).toEqual([]);
      expect(clean(root.querySelector('.resolve__empty')?.textContent)).toBe(
        'Nada pendiente con los pacientes de hoy.',
      );
      expect(clean(root.querySelector('.receivable')?.textContent)).toContain(
        'Por cobrar · 0 pacientes',
      );
    });

    it('si los saldos fallan lo dice, no afirma que no hay nada y el total queda en raya', async () => {
      const screen = await open({ balances: fails() });

      expect(rows(screen.root).map((row) => [row.text, row.action])).toEqual([
        ['Wilson Choque se fue sin diagnóstico.', 'Registrar'],
        ['No pudimos cargar los saldos.', 'Reintentar'],
      ]);
      expect(screen.root.querySelector('.resolve__empty')).toBeNull();
      expect(clean(screen.root.querySelector('.receivable__label')?.textContent)).toBe(
        'Por cobrar',
      );
      expect(clean(screen.root.querySelector('.receivable__amount')?.textContent)).toBe('—');

      screen.finances.listPatients.mockReturnValue(of(BALANCES));
      button(screen.root, 'button.resolve__action').click();
      await render(screen);

      expect(screen.finances.listPatients).toHaveBeenCalledTimes(2);
      expect(rows(screen.root)).toHaveLength(3);
      expect(clean(screen.root.querySelector('.receivable__amount')?.textContent)).toBe(
        'Bs. 8,670.00',
      );
    });

    it('si las fichas fallan no hay filas de diagnóstico y se puede reintentar', async () => {
      const screen = await open({ briefs: fails() });

      expect(rows(screen.root).map((row) => [row.text, row.action])).toEqual([
        ['José Miguel Ramos debe Bs. 1,170.00.', 'Cobrar'],
        ['Valeria Soria viene a las 11:00 y debe Bs. 7,000.00.', 'Cobrar'],
        ['No pudimos revisar los diagnósticos de hoy.', 'Reintentar'],
      ]);

      screen.patients.getBriefs.mockReturnValue(of(BRIEFS));
      button(screen.root, 'button.resolve__action').click();
      await render(screen);

      expect(rows(screen.root)[0].text).toBe('Wilson Choque se fue sin diagnóstico.');
    });

    it('mientras reintenta, el botón lo dice y otro toque no vuelve a pedir', async () => {
      const screen = await open({ balances: fails() });
      const pending = new Subject<Partial<PatientBalance>[]>();
      screen.finances.listPatients.mockReturnValue(pending);
      const retry = button(screen.root, 'button.resolve__action');

      retry.click();
      retry.click();
      await render(screen);

      expect(screen.finances.listPatients).toHaveBeenCalledTimes(2);
      expect(clean(retry.textContent)).toBe('Reintentando…');
      expect(retry.getAttribute('aria-disabled')).toBe('true');
      // Sigue siendo el mismo botón: el foco no se pierde.
      expect(button(screen.root, 'button.resolve__action')).toBe(retry);
    });
  });

  describe('la semana', () => {
    it('recibe los 7 días con la misma cifra de hoy que usa la franja', async () => {
      const screen = await open();
      const week = screen.week()!.week()!;

      expect(week.days.map((day) => day.count)).toEqual([5, 2, 0, 0, 0, 0, 0]);
      expect(week.days[0].ariaLabel).toBe('Hoy, miércoles 23: 5 citas');
      expect(screen.band()!.band()!.count).toBe(5);
    });

    it('sin citas en los 7 días no pide las barras altas de la columna ancha', async () => {
      const { root } = await open({ agenda: of([]) });

      expect(root.querySelector('.home__cols--solo')).not.toBeNull();
      expect(root.querySelector('app-week-bars')?.classList).toContain('home__week--empty');
    });

    it('con alguna cita en los 7 días, la semana sola sí las pide', async () => {
      const tomorrowOnly = WEEK.filter((a) => a.id.startsWith('m'));
      const { root } = await open({ agenda: of(tomorrowOnly) });

      expect(root.querySelector('.home__cols--solo')).not.toBeNull();
      expect(root.querySelector('app-week-bars')?.classList).not.toContain('home__week--empty');
    });
  });

  describe('la próxima jornada', () => {
    it('no aparece mientras hoy quede alguien por atender', async () => {
      const { root } = await open();

      expect(root.querySelector('.home__next')).toBeNull();
    });

    it('con la jornada terminada adelanta el próximo día con su enlace', async () => {
      vi.setSystemTime(at('13:00'));
      const { root } = await open();
      const link = root.querySelector<HTMLAnchorElement>('.home__next .home__link')!;

      expect(clean(root.querySelector('.home__next-text')?.textContent)).toBe(
        'Mañana, jueves 24: 2 citas, de 08:30 a 09:30. Empiezas con Rosa Quispe.',
      );
      expect(clean(link.textContent)).toBe('Ver la agenda de mañana');
      expect(link.getAttribute('href')).toBe('/dashboard/agenda?dia=2026-12-24');
    });

    it('sin nada en la semana no repite el aviso que ya da el bloque de la semana', async () => {
      const { root, week } = await open({ agenda: of([]), schedule: of([]) });

      expect(week()?.week()?.empty).toBe(true);
      expect(root.querySelector('.home__next')).toBeNull();
    });

    it('si hoy hubo citas y no queda nada más en la semana, lo dice', async () => {
      vi.setSystemTime(at('13:00'));
      // Solo atiende los miércoles: no hay otro día de atención en los 7 que se ven.
      const schedule: DoctorScheduleBlock[] = [{ weekday: 3, start: '08:30', end: '12:30' }];
      const { root } = await open({ agenda: of(DAY), schedule: of(schedule) });

      expect(clean(root.querySelector('.home__next-text')?.textContent)).toBe(
        'No tienes citas en los próximos 7 días.',
      );
      expect(root.querySelector('.home__next .home__link')?.getAttribute('href')).toBe(
        '/dashboard/agenda',
      );
    });
  });

  describe('si la agenda no carga', () => {
    it('lo dice en el lugar de la franja, sin panel ni día vacío', async () => {
      const screen = await open({ agenda: fails() });
      const failure = screen.root.querySelector('.failure')!;

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe('Tu jornada de hoy');
      expect(clean(failure.querySelector('.failure__title')?.textContent)).toBe(
        'No pudimos cargar tu agenda de hoy.',
      );
      expect(clean(failure.querySelector('.failure__text')?.textContent)).toBe(
        'Revisa tu conexión y vuelve a intentarlo.',
      );
      expect(clean(failure.querySelector('button')?.textContent)).toBe('Reintentar');
      expect(failure.querySelector('a')?.getAttribute('href')).toBe('/dashboard/agenda');
      expect(clean(failure.querySelector('a')?.textContent)).toBe('Abrir la agenda');
      expect(screen.band()).toBeNull();
      expect(screen.panel()).toBeNull();
      expect(screen.root.querySelector('.home__next')).toBeNull();
      expect(screen.root.textContent).not.toContain('no tienes citas');
    });

    it('la alerta son solo los dos textos: "Reintentar" y "Abrir la agenda" quedan fuera', async () => {
      const screen = await open({ agenda: fails() });
      const failure = screen.root.querySelector('.failure')!;
      const alerts = screen.root.querySelectorAll('[role="alert"]');

      expect(failure.hasAttribute('role')).toBe(false);
      expect(alerts).toHaveLength(1);
      expect(texts(alerts[0] as HTMLElement, 'p')).toEqual([
        'No pudimos cargar tu agenda de hoy.',
        'Revisa tu conexión y vuelve a intentarlo.',
      ]);
      expect(alerts[0].querySelector('button, a')).toBeNull();
      expect(failure.querySelector('.failure__actions button')).not.toBeNull();
    });

    it('la semana lo dice dentro de su bloque y la lista sigue con lo que cargó', async () => {
      const screen = await open({ agenda: fails() });

      expect(screen.week()).toBeNull();
      expect(clean(screen.root.querySelector('.block__failure')?.textContent)).toBe(
        'No pudimos cargar tu semana. Reintentar',
      );
      expect(texts(screen.root, 'h2')).toEqual(['Tus próximos 7 días', 'Para resolver hoy']);
      // No se sabe quién viene hoy: ni filas ni "Nada pendiente", solo el total.
      expect(screen.root.querySelector('.resolve__row')).toBeNull();
      expect(screen.root.querySelector('.resolve__empty')).toBeNull();
      expect(clean(screen.root.querySelector('.receivable__amount')?.textContent)).toBe(
        'Bs. 8,670.00',
      );
      expect(screen.patients.getBriefs).not.toHaveBeenCalled();
    });

    it('"Reintentar" vuelve a pedirla: mientras tanto lo dice y, si falla otra vez, el bloque queda igual', async () => {
      const screen = await open({ agenda: fails() });
      const pending = new Subject<AppointmentAgendaItem[]>();
      screen.appointments.getAgenda.mockReturnValue(pending);
      const retry = button(screen.root, '.failure button');
      retry.focus();

      retry.click();
      retry.click();
      await render(screen);

      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(2);
      expect(clean(retry.textContent)).toBe('Reintentando…');
      expect(retry.getAttribute('aria-disabled')).toBe('true');

      pending.error(new Error('500'));
      await render(screen);

      expect(button(screen.root, '.failure button')).toBe(retry);
      expect(clean(retry.textContent)).toBe('Reintentar');
      expect(retry.getAttribute('aria-disabled')).toBe('false');
      // El foco sigue en el botón.
      expect(document.activeElement).toBe(retry);
    });

    it('cuando el reintento carga y su botón desaparece, el foco pasa al titular', async () => {
      const screen = await open({ agenda: fails() });
      screen.appointments.getAgenda.mockReturnValue(of(WEEK));
      const retry = button(screen.root, '.failure button');
      retry.focus();

      retry.click();
      await render(screen);

      const title = screen.root.querySelector('h1')!;
      expect(clean(title.textContent)).toBe('Vas en la tercera de cinco. Terminas a las 11:30.');
      expect(title.getAttribute('tabindex')).toBe('-1');
      expect(document.activeElement).toBe(title);
    });

    it('si el doctor ya movió el foco a otro lado, el reintento no se lo quita', async () => {
      const screen = await open({ balances: fails() });
      screen.finances.listPatients.mockReturnValue(of(BALANCES));
      const elsewhere = screen.root.querySelector<HTMLAnchorElement>('.receivable')!;

      button(screen.root, 'button.resolve__action').click();
      elsewhere.focus();
      await render(screen);

      expect(document.activeElement).toBe(elsewhere);
    });

    it('cuando el reintento carga, aparece el día y pide las fichas', async () => {
      const screen = await open({ agenda: fails() });
      screen.appointments.getAgenda.mockReturnValue(of(WEEK));

      button(screen.root, '.block__failure button').click();
      await render(screen);

      expect(screen.root.querySelector('.failure')).toBeNull();
      expect(screen.band()!.band()!.count).toBe(5);
      expect(screen.panel()!.appointment()?.id).toBe('a3');
      expect(screen.patients.getBriefs).toHaveBeenCalledTimes(1);
    });
  });

  describe('si una recarga falla', () => {
    it('no vacía lo que ya se veía: avisa de qué hora es y deja reintentar', async () => {
      const screen = await open();
      screen.appointments.getAgenda.mockReturnValue(fails());

      vi.setSystemTime(at('10:20'));
      setVisibility('visible');
      await render(screen);

      expect(screen.band()!.band()!.count).toBe(5);
      expect(screen.panel()!.appointment()?.id).toBe('a3');
      expect(screen.root.querySelector('.failure')).toBeNull();
      expect(texts(screen.root, '.home__notice')).toEqual([
        'No pudimos actualizar tu agenda. Lo que ves es de las 10:10. Reintentar',
      ]);

      screen.appointments.getAgenda.mockReturnValue(of(WEEK));
      button(screen.root, '.home__notice button').click();
      await render(screen);

      expect(screen.root.querySelector('.home__notice')).toBeNull();
    });
  });

  describe('si falla algo de lo demás', () => {
    it('sin horario la franja usa un rango de respaldo y el titular no afirma nada de él', async () => {
      const screen = await open({ schedule: fails() });

      expect(screen.band()!.band()!.count).toBe(5);
      expect(texts(screen.root, '.home__notice')).toEqual([
        'No pudimos cargar tu horario de atención. Reintentar',
      ]);

      screen.appointments.getMySchedule.mockReturnValue(of(SCHEDULE));
      button(screen.root, '.home__notice button').click();
      await render(screen);

      expect(screen.appointments.getMySchedule).toHaveBeenCalledTimes(2);
      expect(screen.root.querySelector('.home__notice')).toBeNull();
      expect(screen.band()!.band()!.ariaLabel).toBe('Tu jornada de hoy, de 08:30 a 12:30: 5 citas');
    });

    it('sin horario y sin citas no dice "Hoy no atiendes"', async () => {
      const screen = await open({ agenda: of([]), schedule: fails() });

      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe('Hoy no tienes citas.');
    });

    it('si no cargan los horarios bloqueados lo avisa y deja reintentar', async () => {
      const screen = await open({ timeBlocks: fails() });

      expect(screen.band()!.band()!.count).toBe(5);
      expect(texts(screen.root, '.home__notice')).toEqual([
        'No pudimos cargar tus horarios bloqueados. Reintentar',
      ]);

      screen.appointments.getTimeBlocks.mockReturnValue(of([]));
      button(screen.root, '.home__notice button').click();
      await render(screen);

      expect(screen.appointments.getTimeBlocks).toHaveBeenCalledTimes(2);
      expect(screen.root.querySelector('.home__notice')).toBeNull();
    });
  });

  describe('volver a la pestaña', () => {
    it('antes de 5 minutos solo pone el reloj en hora', async () => {
      const screen = await open();

      vi.setSystemTime(at('10:14'));
      setVisibility('visible');
      await render(screen);

      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(1);
      expect(screen.band()!.band()!.marker?.label).toBe('10:14');
    });

    it('después de 5 minutos vuelve a pedir el día sin vaciar lo que se ve', async () => {
      const screen = await open();
      const pending = new Subject<AppointmentAgendaItem[]>();
      screen.appointments.getAgenda.mockReturnValue(pending);

      vi.setSystemTime(at('10:15'));
      setVisibility('visible');
      await render(screen);

      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(2);
      expect(screen.appointments.getMySchedule).toHaveBeenCalledTimes(2);
      expect(screen.appointments.getTimeBlocks).toHaveBeenCalledTimes(2);
      expect(screen.finances.listPatients).toHaveBeenCalledTimes(2);
      // Mientras llega la respuesta, la franja sigue en pantalla.
      expect(screen.band()!.band()!.count).toBe(5);

      pending.next(DAY.slice(0, 4));
      await render(screen);

      expect(screen.band()!.band()!.count).toBe(4);
      expect(screen.patients.getBriefs).toHaveBeenCalledTimes(2);
    });

    it('al pasar al fondo no pide nada', async () => {
      const screen = await open();

      vi.setSystemTime(at('11:00'));
      setVisibility('hidden');
      await render(screen);

      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(1);
    });

    it('si cambió la fecha en Bolivia pide el día nuevo y lo muestra en gris mientras llega', async () => {
      const screen = await open();
      screen.band()!.picked.emit('a5');
      await render(screen);
      screen.appointments.getAgenda.mockReturnValue(NEVER);

      // Un minuto después de la medianoche de Bolivia.
      vi.setSystemTime(at('00:01', TOMORROW));
      setVisibility('visible');
      await render(screen);

      expect(screen.appointments.getAgenda).toHaveBeenLastCalledWith({
        from: TOMORROW,
        to: '2026-12-31',
      });
      expect(screen.appointments.getTimeBlocks).toHaveBeenLastCalledWith(TOMORROW, '2026-12-25');
      expect(clean(screen.root.querySelector('.home__hello')?.textContent)).toBe(
        'Buenos días, Dr. Ariel · jueves 24 de diciembre',
      );
      expect(screen.band()!.band()).toBeNull();
      expect(clean(screen.root.querySelector('output')?.textContent)).toBe('');
    });

    it('al salir de la pantalla deja de escuchar', async () => {
      const screen = await open();
      screen.fixture.destroy();

      vi.setSystemTime(at('11:00'));
      setVisibility('visible');

      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(1);
    });
  });

  describe('el reloj', () => {
    it('avanza al empezar cada minuto, sin volver a pedir la agenda', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date(at('10:29').getTime() + 40_000));
      const screen = setup();
      screen.fixture.detectChanges();
      expect(screen.band()!.selectedId()).toBe('a3');

      // Faltan 20 segundos para las 10:30.
      vi.advanceTimersByTime(19_000);
      screen.fixture.detectChanges();
      expect(screen.band()!.selectedId()).toBe('a3');

      vi.advanceTimersByTime(1_000);
      screen.fixture.detectChanges();
      expect(screen.band()!.selectedId()).toBe('a4');
      expect(screen.band()!.band()!.marker?.label).toBe('10:30');

      vi.advanceTimersByTime(60_000);
      screen.fixture.detectChanges();
      expect(screen.band()!.band()!.marker?.label).toBe('10:31');
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(1);
    });

    it('si con el minuto cambia la fecha, pide el día nuevo', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      vi.setSystemTime(new Date(at('23:59').getTime() + 30_000));
      const screen = setup();
      screen.fixture.detectChanges();

      vi.advanceTimersByTime(30_000);
      screen.fixture.detectChanges();

      expect(screen.appointments.getAgenda).toHaveBeenLastCalledWith({
        from: TOMORROW,
        to: '2026-12-31',
      });
    });

    it('al salir de la pantalla el reloj se detiene', async () => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
      const screen = setup();
      screen.fixture.detectChanges();

      screen.fixture.destroy();

      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('la hoja de la cita', () => {
    it('"Más opciones de la cita" pone la cita en la URL, conservando lo demás', async () => {
      const screen = await open();

      screen.panel()!.moreOptions.emit('a3');

      expect(screen.navigate).toHaveBeenCalledWith([], {
        queryParams: { cita: 'a3' },
        queryParamsHandling: 'merge',
      });
    });

    it('con ?cita= en la URL muestra la hoja de esa cita y deja ese bloque elegido', async () => {
      const screen = await open({ cita: 'a2' });

      expect(screen.dialog()!.appointment()?.id).toBe('a2');
      expect(screen.band()!.selectedId()).toBe('a2');
      expect(screen.panel()!.appointment()?.name).toBe('Wilson Choque');
      // Llegó por la URL: no lo eligió el doctor, así que no se anuncia.
      expect(clean(screen.root.querySelector('output')?.textContent)).toBe('');
    });

    it('al cerrar la hoja ese bloque sigue elegido', async () => {
      const screen = await open({ cita: 'a2' });

      screen.fixture.componentRef.setInput('cita', undefined);
      await render(screen);

      expect(screen.dialog()).toBeNull();
      expect(screen.band()!.selectedId()).toBe('a2');
    });

    it('una cita que no es de hoy no abre nada ni cambia el elegido', async () => {
      const screen = await open({ cita: 'm1' });

      expect(screen.dialog()).toBeNull();
      expect(screen.band()!.selectedId()).toBe('a3');
    });

    it('cerrar la hoja que llegó por enlace limpia la URL; la que se abrió aquí vuelve atrás', async () => {
      const screen = await open({ cita: 'a3' });
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

      screen.dialog()!.closed.emit();
      expect(screen.navigate).toHaveBeenLastCalledWith([], {
        queryParams: { cita: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      expect(back).not.toHaveBeenCalled();

      screen.panel()!.moreOptions.emit('a3');
      screen.dialog()!.closed.emit();
      expect(back).toHaveBeenCalledTimes(1);

      // Ya no cuenta como abierta aquí.
      screen.dialog()!.closed.emit();
      expect(back).toHaveBeenCalledTimes(1);
    });

    it('al cerrar la hoja que se abrió aquí, el foco vuelve a donde estaba', async () => {
      const screen = await open();
      // El panel es un doble: cualquier control de la pantalla sirve de punto de partida.
      const opener = screen.root.querySelector<HTMLAnchorElement>('.receivable')!;
      opener.focus();

      screen.panel()!.moreOptions.emit('a3');
      screen.fixture.componentRef.setInput('cita', 'a3');
      await render(screen);
      opener.blur();
      expect(document.activeElement).not.toBe(opener);

      screen.fixture.componentRef.setInput('cita', undefined);
      await render(screen);

      expect(screen.dialog()).toBeNull();
      expect(document.activeElement).toBe(opener);
    });

    it('una hoja que llegó por enlace no mueve el foco al cerrarse', async () => {
      const screen = await open({ cita: 'a3' });
      const before = document.activeElement;

      screen.fixture.componentRef.setInput('cita', undefined);
      await render(screen);

      expect(document.activeElement).toBe(before);
    });

    it('registrar tratamiento y reprogramar llevan a su pantalla', async () => {
      const screen = await open({ cita: 'a3' });

      screen.dialog()!.registerTreatment.emit('p3');
      screen.dialog()!.reschedule.emit(DAY[2]);

      expect(screen.navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'p3', 'tratamiento']);
      expect(screen.navigate).toHaveBeenCalledWith(['/dashboard/agenda'], {
        queryParams: { reprogramar: 'a3' },
      });
    });

    it('después de ir a otra pantalla desde la hoja, cerrarla ya no vuelve atrás', async () => {
      const screen = await open({ cita: 'a3' });
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

      screen.panel()!.moreOptions.emit('a3');
      screen.dialog()!.reschedule.emit(DAY[2]);
      screen.dialog()!.closed.emit();

      expect(back).not.toHaveBeenCalled();
    });

    it('cancelar avisa, cierra la hoja, libera el bloque al instante y recarga la agenda', async () => {
      const screen = await open({ cita: 'a4' });
      const show = vi.spyOn(TestBed.inject(ToastService), 'show');
      screen.appointments.getAgenda.mockReturnValue(NEVER);

      screen.dialog()!.cancelled.emit();
      await render(screen);

      expect(show).toHaveBeenCalledWith('Cita cancelada. El horario quedó libre.');
      expect(screen.navigate).toHaveBeenLastCalledWith([], {
        queryParams: { cita: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(2);
      // Sin esperar la respuesta: el bloque ya no está y el titular cuenta cuatro.
      expect(screen.band()!.band()!.appointmentIds).toEqual(['a1', 'a2', 'a3', 'a5']);
      expect(clean(screen.root.querySelector('h1')?.textContent)).toBe(
        'Vas en la tercera de cuatro. Terminas a las 11:30.',
      );
    });

    it('marcar "No asistió" se ve en la franja y en el panel sin recargar', async () => {
      const screen = await open({ cita: 'a1' });

      screen.dialog()!.attendanceChanged.emit({ ...DAY[0], status: 'no_show' });
      await render(screen);

      expect(screen.panel()!.appointment()?.stateLabel).toBe('No asistió');
      expect(screen.dialog()!.appointment()?.status).toBe('no_show');
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(1);
    });

    it('al unir la cita a una ficha, la hoja sigue abierta con el paciente y se vuelve a cargar la agenda', async () => {
      const screen = await open({ cita: 'a1' });

      screen.dialog()!.linked.emit({ ...DAY[0], patientId: 'p-nueva', patientFirstName: 'Lucía' });
      await render(screen);

      expect(screen.dialog()!.appointment()).not.toBeNull();
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(2);
    });

    it('una recarga que salió antes de marcar "No asistió" no lo pisa: se descarta y se pide otra', async () => {
      const screen = await open({ cita: 'a1' });
      const stale = new Subject<AppointmentAgendaItem[]>();
      const fresh = new Subject<AppointmentAgendaItem[]>();
      screen.appointments.getAgenda.mockReturnValueOnce(stale).mockReturnValueOnce(fresh);
      // Vuelve a la pestaña: la recarga queda en curso.
      vi.setSystemTime(at('10:15'));
      setVisibility('visible');
      await render(screen);
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(2);

      const noShow: AppointmentAgendaItem = { ...DAY[0], status: 'no_show' };
      screen.dialog()!.attendanceChanged.emit(noShow);
      await render(screen);
      expect(screen.appointments.getAgenda).toHaveBeenCalledTimes(3);

      // Llega la respuesta de antes del cambio, con la cita todavía confirmada.
      stale.next(WEEK);
      await render(screen);

      expect(screen.panel()!.appointment()?.stateLabel).toBe('No asistió');
      expect(screen.dialog()!.appointment()?.status).toBe('no_show');

      fresh.next(WEEK.map((a) => (a.id === 'a1' ? noShow : a)));
      await render(screen);

      expect(screen.panel()!.appointment()?.stateLabel).toBe('No asistió');
    });

    it('al cancelar la última cita del día, el foco pasa al titular y no se pierde', async () => {
      const screen = await open({ agenda: of([DAY[2]]) });
      vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);
      // El panel es un doble: su elemento hace de "Más opciones de la cita".
      const opener = screen.root.querySelector<HTMLElement>('app-day-patient-panel')!;
      opener.tabIndex = -1;
      opener.focus();
      screen.panel()!.moreOptions.emit('a3');
      screen.fixture.componentRef.setInput('cita', 'a3');
      await render(screen);
      screen.appointments.getAgenda.mockReturnValue(NEVER);

      screen.dialog()!.cancelled.emit();
      await render(screen);

      const title = screen.root.querySelector('h1')!;
      expect(screen.panel()).toBeNull();
      expect(opener.isConnected).toBe(false);
      expect(clean(title.textContent)).toBe('Hoy no tienes citas. Atiendes de 08:30 a 12:30.');
      expect(document.activeElement).toBe(title);
    });
  });
});
