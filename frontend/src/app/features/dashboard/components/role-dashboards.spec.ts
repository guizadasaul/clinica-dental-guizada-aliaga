import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { NEVER, of, throwError, type Observable } from 'rxjs';
import { PatientDashboardComponent } from './patient-dashboard/patient-dashboard';
import { AdminDashboardComponent } from './admin-dashboard/admin-dashboard';
import { AuthService } from '../../../auth/application/auth.service';
import { AppointmentsService } from '../../appointments/services/appointments.service';
import type { PatientAppointment } from '../../appointments/models/appointment.model';
import { QuotesService } from '../../quotes/services/quotes.service';
import type { Quote, QuoteLine } from '../../quotes/models/quote.model';
import { ReportsPageComponent, type ReportFilters } from '../../reports/components/reports-page/reports-page';
import { AdminDoctorsService } from '../../admin/services/admin-doctors.service';
import { TestimonialsService } from '../../testimonials/services/testimonials.service';
import type { AdminDoctorSummary } from '../../admin/models/admin-doctor.model';

function auth(displayName: string | null) {
  return { provide: AuthService, useValue: { currentUser: signal({ displayName }) } };
}

describe('PatientDashboardComponent', () => {
  interface SetupOptions {
    name?: string | null;
    upcoming?: Observable<PatientAppointment[]>;
    past?: Observable<PatientAppointment[]>;
    quotes?: Observable<Partial<Quote>[]>;
  }

  function setup(options: SetupOptions = {}) {
    TestBed.configureTestingModule({
      imports: [PatientDashboardComponent],
      providers: [
        provideRouter([]),
        auth(options.name === undefined ? 'Ana Pérez' : options.name),
        {
          provide: AppointmentsService,
          useValue: {
            getMyUpcoming: () => options.upcoming ?? of([]),
            getMyPast: () => options.past ?? of([]),
          },
        },
        { provide: QuotesService, useValue: { getMine: () => options.quotes ?? of([]) } },
      ],
    });
    const fixture = TestBed.createComponent(PatientDashboardComponent);
    fixture.detectChanges();
    return { fixture, root: fixture.nativeElement as HTMLElement };
  }

  const cita = (id: string, iso: string, extra: Partial<PatientAppointment> = {}): PatientAppointment => ({
    id,
    appointmentDatetime: iso,
    durationMinutes: 60,
    doctorName: 'Saul Guizada',
    doctorWhatsapp: null,
    treatmentName: 'Control de ortodoncia',
    status: 'confirmed',
    ...extra,
  });

  it('en el inicio saluda por el primer nombre, o como "Paciente" si no hay nombre', () => {
    const hello = (root: HTMLElement) => root.querySelector('.patient__hello')?.textContent;
    expect(hello(setup().root)).toContain(', Ana · ');
    TestBed.resetTestingModule();
    expect(hello(setup({ name: null }).root)).toContain(', Paciente · ');
  });

  it('el titular dice cuándo es la próxima cita; mientras carga no dice nada', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-24T13:00:00Z'));
    const title = (root: HTMLElement) => root.querySelector('h1');
    const { root } = setup({ upcoming: of([cita('a', '2026-09-29T14:00:00.000Z')]) });
    expect(title(root)?.textContent).toBe('Tu próxima cita es el martes 29 de septiembre a las 10:00.');
    TestBed.resetTestingModule();
    expect(title(setup().root)?.textContent).toBe('No tienes citas programadas.');
    TestBed.resetTestingModule();
    expect(title(setup({ upcoming: NEVER }).root)?.getAttribute('aria-busy')).toBe('true');
    vi.useRealTimers();
  });

  // CLI-209: sin accesos rápidos, sin "Tratamientos activos" ni "Solicitar cita".
  it('ya no muestra accesos rápidos ni la solicitud de citas', () => {
    const text = setup().root.textContent ?? '';

    expect(text).not.toContain('Acciones rápidas');
    expect(text).not.toContain('Tratamientos activos');
    expect(text).not.toContain('Solicitar cita');
  });

  // CLI-267: la próxima cita es la tarjeta protagonista del inicio.
  describe('próxima cita', () => {
    it('muestra la más cercana como tarjeta de cita, con cómo llegar y cambiarla, y lleva a las demás', () => {
      const { root } = setup({
        upcoming: of([
          cita('a', '2026-09-29T14:00:00.000Z'),
          cita('b', '2026-10-06T14:00:00.000Z', { treatmentName: null }),
        ]),
      });
      const tickets = root.querySelectorAll('app-appointment-ticket');
      const ticket = tickets[0];

      // Solo la más cercana es protagonista; las demás están en "Citas".
      expect(tickets).toHaveLength(1);
      expect(ticket.classList).toContain('ticket--hero');
      expect(ticket.querySelector('.ticket__day')?.textContent).toBe('29');
      expect(ticket.querySelector('.ticket__weekday')?.textContent).toBe('Martes');
      expect(ticket.querySelector('.ticket__time')?.textContent).toBe('10:00 – 11:00');
      expect(ticket.querySelector('.ticket__title')?.textContent).toBe('Control de ortodoncia');
      expect(ticket.querySelector('.ticket__doctor')?.textContent).toContain('Saul Guizada');
      const actions = [...root.querySelectorAll<HTMLAnchorElement>('.appt-actions__btn')];
      expect(actions.map((a) => a.textContent?.trim())).toEqual([
        expect.stringContaining('Cambiar o cancelar'),
        expect.stringContaining('Cómo llegar'),
        expect.stringContaining('Llamar'),
      ]);
      expect(decodeURIComponent(actions[0].href)).toContain('Quiero cambiar o cancelar mi cita del martes, 29 de septiembre a las 10:00 con Saul Guizada.');
      expect(actions[1].href).toBe('https://maps.app.goo.gl/t5Nz2xa5k1kMkMeJ9');
      expect(actions[2].getAttribute('href')).toBe('tel:+59157744250');
      expect(root.querySelector('.appt-actions__address')?.textContent).toContain('Quillacollo');
      const more = root.querySelector<HTMLAnchorElement>('.patient__link')!;
      expect(more.textContent).toContain('Y 1 cita más');
      expect(more.getAttribute('href')).toBe('/dashboard/citas');
    });

    it('sin citas ofrece pedirla por WhatsApp, con su nombre', () => {
      const { root } = setup();

      expect(root.querySelector('.patient-empty')?.textContent).toContain('Pide tu cita por WhatsApp');
      const request = root.querySelector<HTMLAnchorElement>('.patient-empty .patient__cta')!;
      expect(request.textContent).toContain('Pedir cita');
      expect(new URL(request.href).searchParams.get('text')).toBe('Hola, soy Ana Pérez. Quiero pedir una cita.');
      // Todavía no lo atendió nadie: va a la clínica, donde responde el asistente.
      expect(new URL(request.href).pathname).toBe('/59157744250');
      expect(root.querySelector('.patient-empty__sub')?.textContent).toBe('La clínica te responde con el horario.');
    });

    it('con el número de su doctor, "Cambiar o cancelar" le escribe a él y no a la clínica', () => {
      const { root } = setup({
        upcoming: of([cita('a-1', '2026-09-29T14:00:00.000Z', { doctorWhatsapp: '+59167402602' })]),
      });

      const change = root.querySelector<HTMLAnchorElement>('.appt-actions__btn')!;
      expect(new URL(change.href).pathname).toBe('/59167402602');
      expect(new URL(change.href).searchParams.get('text')).toBe(
        'Hola, soy Ana Pérez. Quiero cambiar o cancelar mi cita del martes, 29 de septiembre a las 10:00.',
      );
    });

    it('sin citas pero con un doctor que ya lo atendió, la pide a ese doctor y se lo dice', () => {
      const { root } = setup({
        past: of([
          cita('a-0', '2026-08-04T14:00:00.000Z', { doctorName: 'Dra. Lucía Mamani', doctorWhatsapp: '+59167402602' }),
        ]),
      });

      const request = root.querySelector<HTMLAnchorElement>('.patient-empty .patient__cta')!;
      expect(new URL(request.href).pathname).toBe('/59167402602');
      expect(new URL(request.href).searchParams.get('text')).toBe('Hola, soy Ana Pérez. Quiero pedir una cita.');
      expect(root.querySelector('.patient-empty__sub')?.textContent).toBe('Dra. Lucía Mamani te responde con el horario.');
    });

    it('si falla la consulta, también muestra el estado vacío', () => {
      const { root } = setup({ upcoming: throwError(() => new Error('500')) });

      expect(root.querySelector('.patient-empty')).toBeTruthy();
    });

    it('mientras carga lo dice', () => {
      const { root } = setup({ upcoming: NEVER });

      expect(root.textContent).toContain('Cargando tus citas...');
    });
  });

  // CLI-267: primero el saldo, después las visitas.
  describe('resumen', () => {
    const kpi = (root: HTMLElement, i: number) => root.querySelectorAll('.kpi')[i === 0 ? 1 : 0];

    it('cuenta las visitas pasadas sin las "No asistió"', () => {
      const { root } = setup({
        past: of([
          cita('c', '2026-09-10T14:00:00.000Z'),
          cita('b', '2026-08-10T14:00:00.000Z', { status: 'no_show' }),
          cita('a', '2025-03-14T14:00:00.000Z', { status: 'attended' }),
        ]),
      });

      expect(kpi(root, 0).querySelector('.kpi__value')?.textContent?.trim()).toBe('2');
      expect(kpi(root, 0).querySelector('.kpi__label')?.textContent).toContain('Visitas a la clínica');
    });

    it('una sola visita va en singular; mientras carga, un guion', () => {
      const one = setup({ past: of([cita('a', '2026-09-10T14:00:00.000Z')]) });
      expect(kpi(one.root, 0).querySelector('.kpi__label')?.textContent).toContain('Visita a la clínica');
      TestBed.resetTestingModule();
      const loading = setup({ past: NEVER, quotes: NEVER });
      expect(kpi(loading.root, 0).querySelector('.kpi__value')?.textContent?.trim()).toBe('—');
      expect(kpi(loading.root, 1).querySelector('.kpi__value')?.textContent?.trim()).toBe('—');
    });

    it('el saldo suma los presupuestos compartidos y, si debe, "Pagar" lleva a Pagos', () => {
      const { root } = setup({
        quotes: of([
          { totalAmount: 1000, totalPaid: 400, balance: 600 },
          { totalAmount: 1000, totalPaid: 900, balance: 100 },
        ]),
      });

      expect(kpi(root, 1).querySelector('.kpi__value')?.textContent).toContain('Bs. 700,00');
      // Si debe algo, la acción es pagar.
      const pay = root.querySelector<HTMLAnchorElement>('.patient__cta--pay')!;
      expect(pay.textContent).toContain('Pagar');
      expect(pay.getAttribute('href')).toBe('/dashboard/pagos');
    });

    it('al día, "Ver pagos" en vez de "Pagar"; la cifra de visitas lleva a Citas', () => {
      const { root } = setup({ quotes: of([{ totalAmount: 100, totalPaid: 100, balance: 0 }]) });

      expect(root.querySelector('.patient__cta--pay')).toBeNull();
      expect(root.querySelector<HTMLAnchorElement>('.kpi__link')!.getAttribute('href')).toBe('/dashboard/pagos');
      expect(root.querySelector<HTMLAnchorElement>('.kpi--link')!.getAttribute('href')).toBe('/dashboard/citas');
    });
  });

  // CLI-262
  describe('pendientes', () => {
    const line = (key: string, extra: Partial<QuoteLine>): QuoteLine => ({
      key,
      treatmentName: key,
      toothNumbers: [],
      total: 100,
      paid: 0,
      pending: 100,
      performedAt: null,
      ...extra,
    });
    const items = (root: HTMLElement, group: number) =>
      [...root.querySelectorAll('.pending__group')[group].querySelectorAll('.pending__item')].map((i) =>
        i.textContent!.replace(/\s+/g, ' ').trim(),
      );

    it('lista lo que falta realizar y lo que falta pagar, y lleva a sus tratamientos', () => {
      const { root } = setup({
        quotes: of([
          {
            balance: 450,
            lines: [
              line('Resina', { toothNumbers: [16], performedAt: '2026-09-01', paid: 50, pending: 50 }),
              line('Conducto', { toothNumbers: [21, 22], total: 400, pending: 400 }),
              line('Limpieza', { performedAt: '2026-08-01', paid: 100, pending: 0 }),
            ],
          },
        ]),
      });

      expect(items(root, 0)).toEqual(['Conducto · piezas 21, 22']);
      expect(items(root, 1)).toEqual(['Resina · pieza 16Bs. 50,00', 'Conducto · piezas 21, 22Bs. 400,00']);
      const link = [...root.querySelectorAll<HTMLAnchorElement>('.patient__link')].find((b) =>
        b.textContent?.includes('Ver mis tratamientos'),
      )!;
      expect(link.getAttribute('href')).toBe('/dashboard/tratamientos');
    });

    it('al día, lo dice', () => {
      const { root } = setup({
        quotes: of([{ balance: 0, lines: [line('Limpieza', { performedAt: '2026-08-01', paid: 100, pending: 0 })] }]),
      });
      expect(root.textContent).toContain('Estás al día');
      expect(root.querySelector('.pending')).toBeNull();
    });
  });

  it('el contacto abre WhatsApp de la clínica con un mensaje con su nombre, sin emojis', () => {
    const link = setup().root.querySelector<HTMLAnchorElement>('.patient__whatsapp')!;
    // CLI-268: con el logo de WhatsApp, no el ícono genérico de chat.
    expect(link.querySelector('app-whatsapp-icon svg')).not.toBeNull();
    expect(link.textContent).not.toContain('chat');
    const url = new URL(link.href);

    expect(url.origin + url.pathname).toBe('https://wa.me/59157744250');
    expect(url.searchParams.get('text')).toBe(
      'Hola, soy Ana Pérez. Quisiera hacer una consulta sobre mi atención en la clínica.',
    );
    expect(link.target).toBe('_blank');
  });

  it.each([
    [9, 'Buenos días'],
    [15, 'Buenas tardes'],
    [21, 'Buenas noches'],
  ])('a las %i h saluda con "%s"', (hour, greeting) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // En hora de Bolivia (UTC-4), esté donde esté el aparato.
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 24, hour + 4)));

    expect(setup().root.textContent).toContain(greeting);
    vi.useRealTimers();
  });
});

describe('AdminDashboardComponent', () => {
  @Component({ selector: 'app-reports-page', standalone: true, template: 'reportes' })
  class ReportsStub {
    readonly embedded = input(false);
    readonly initialFilters = input<Partial<ReportFilters>>({});
    readonly filtersChange = output<ReportFilters>();
  }

  const doctor = (id: string, extra: Partial<AdminDoctorSummary>): AdminDoctorSummary =>
    ({ id, isActive: true, registrationStatus: 'active', ...extra }) as AdminDoctorSummary;

  function setup(
    options: {
      name?: string | null;
      pending?: number | null;
      pendingFailed?: boolean;
      doctors?: Observable<AdminDoctorSummary[]>;
      query?: Record<string, string>;
    } = {},
  ) {
    const testimonials = {
      pendingCount: signal<number | null>(options.pending === undefined ? 2 : options.pending),
      pendingFailed: signal(options.pendingFailed ?? false),
      refreshPendingCount: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [AdminDashboardComponent],
      providers: [
        provideRouter([]),
        auth(options.name === undefined ? 'Marylu Aliaga' : options.name),
        { provide: TestimonialsService, useValue: testimonials },
        {
          provide: AdminDoctorsService,
          useValue: {
            getAll: () =>
              options.doctors ??
              of([
                doctor('a', { registrationStatus: 'pending' }),
                doctor('b', {}),
                doctor('c', { registrationStatus: 'pending', isActive: false }),
              ]),
          },
        },
      ],
    });
    TestBed.overrideComponent(AdminDashboardComponent, {
      remove: { imports: [ReportsPageComponent] },
      add: { imports: [ReportsStub] },
    });
    const fixture = TestBed.createComponent(AdminDashboardComponent);
    for (const [key, value] of Object.entries(options.query ?? {})) {
      fixture.componentRef.setInput(key, value);
    }
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const reports = () => fixture.debugElement.query((d) => d.componentInstance instanceof ReportsStub).componentInstance as ReportsStub;
    return { fixture, root, testimonials, reports };
  }

  const title = (root: HTMLElement) => root.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim();
  const links = (root: HTMLElement) =>
    [...root.querySelectorAll('.admin__link')].map((l) => [l.textContent, l.getAttribute('href')]);

  it('saluda por el primer nombre, o como "Administrador"', () => {
    expect(setup().root.querySelector('.admin__hello')?.textContent).toContain(', Marylu · ');
    TestBed.resetTestingModule();
    expect(setup({ name: null }).root.querySelector('.admin__hello')?.textContent).toContain(', Administrador · ');
  });

  it('el titular dice lo pendiente y lleva a resolverlo (sin contar a los dados de baja)', () => {
    const { root, testimonials } = setup();

    expect(testimonials.refreshPendingCount).toHaveBeenCalled();
    expect(title(root)).toBe('Hay dos comentarios por revisar. Un doctor todavía no se registra.');
    expect(links(root)).toEqual([
      ['Revisar comentarios', '/dashboard/comentarios'],
      ['Enviar invitación', '/dashboard/doctores?vista=invitar&doctor=a'],
    ]);
  });

  it('con todo al día lo dice, sin enlaces', () => {
    const { root } = setup({ pending: 0, doctors: of([doctor('b', {})]) });

    expect(title(root)).toContain('Estás al día.');
    expect(links(root)).toEqual([]);
  });

  it('mientras carga no adelanta nada; si algo falla, no dice que está al día', () => {
    const loading = setup({ pending: 0, doctors: NEVER });
    expect(loading.root.querySelector('h1')?.getAttribute('aria-busy')).toBe('true');
    TestBed.resetTestingModule();
    expect(setup({ pending: null, doctors: of([]) }).root.querySelector('h1')?.getAttribute('aria-busy')).toBe('true');
    TestBed.resetTestingModule();
    const failed = setup({ pending: null, pendingFailed: true, doctors: throwError(() => new Error('500')) });
    expect(title(failed.root)).toBe('Así va la clínica.');
  });

  it('los reportes van incrustados, con los filtros de la URL', () => {
    const { reports } = setup({ query: { periodo: 'month', doctor: 'doc-1', pestana: 'financiero' } });

    expect(reports().embedded()).toBe(true);
    expect(reports().initialFilters()).toEqual({ preset: 'month', from: null, to: null, doctorId: 'doc-1', tab: 'financial' });
  });

  it('cambiar un filtro lo escribe en la URL sin sumar una entrada al historial', () => {
    const { reports } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    reports().filtersChange.emit({ preset: 'custom', from: '2026-09-01', to: '2026-09-30', doctorId: null, tab: 'operational' });

    expect(navigate).toHaveBeenCalledWith([], {
      queryParams: { periodo: 'custom', desde: '2026-09-01', hasta: '2026-09-30', doctor: null, pestana: null },
      replaceUrl: true,
    });
  });

  it.each([
    [9, 'Buenos días'],
    [15, 'Buenas tardes'],
    [21, 'Buenas noches'],
  ])('a las %i h saluda con "%s"', (hour, greeting) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // En hora de Bolivia (UTC-4), esté donde esté el aparato.
    vi.setSystemTime(new Date(Date.UTC(2026, 8, 24, hour + 4)));

    expect(setup().root.textContent).toContain(greeting);
    vi.useRealTimers();
  });
});
