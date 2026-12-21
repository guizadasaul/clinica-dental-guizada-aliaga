import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { DecimalPipe, Location } from '@angular/common';
import { provideRouter, Router, RouterLink } from '@angular/router';
import { NEVER, Observable, of, throwError } from 'rxjs';
import { DoctorDashboardComponent } from './doctor-dashboard';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { FinancesService } from '../../../finances/services/finances.service';
import type { PatientBalance } from '../../../finances/models/finance.model';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type { AppointmentAgendaItem } from '../../../appointments/models/appointment.model';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { ToastService } from '../../../../shared/services/toast.service';

// La hoja de detalle tiene su propio spec: aquí se prueba cuándo se abre y qué
// hace el inicio con lo que la hoja avisa.
@Component({ selector: 'app-appointment-detail-dialog', standalone: true, template: 'detalle' })
class DetailDialogStub {
  readonly appointment = input<AppointmentAgendaItem | null>(null);
  readonly registerTreatment = output<string>();
  readonly reschedule = output<AppointmentAgendaItem>();
  readonly cancelled = output<void>();
  readonly attendanceChanged = output<AppointmentAgendaItem>();
  readonly closed = output<void>();
}

function agendaItem(overrides: Partial<AppointmentAgendaItem> = {}): AppointmentAgendaItem {
  return {
    id: 'appt-1',
    appointmentDatetime: '2026-09-24T13:30:00.000Z',
    status: 'confirmed',
    patientId: 'patient-1',
    patientFirstName: 'Ana',
    patientLastNamePaternal: 'Pérez',
    patientPhone: '+59170000000',
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doctor-1',
    doctorName: null,
    doctorColor: null,
    durationMinutes: 30,
    source: 'public_web',
    treatmentId: null,
    treatmentName: null,
    notes: null,
    cancelledAt: null,
    ...overrides,
  };
}

function setup(
  options: {
    cita?: string;
    displayName?: string | null;
    agenda?: Observable<AppointmentAgendaItem[]>;
    myPatients?: Observable<unknown[]>;
    balances?: Observable<Partial<PatientBalance>[]>;
  } = {},
) {
  const appointments = { getAgenda: vi.fn().mockReturnValue(options.agenda ?? of([agendaItem()])) };
  const patients = { getAll: vi.fn().mockReturnValue(options.myPatients ?? of([{}, {}, {}])) };
  const finances = { listPatients: vi.fn().mockReturnValue(options.balances ?? of([])) };
  const user = signal(
    options.displayName === undefined
      ? { id: 'doc-1', displayName: 'Dr. Ariel Guizada', photoURL: null }
      : { id: 'doc-1', displayName: options.displayName, photoURL: null },
  );
  TestBed.configureTestingModule({
    imports: [DoctorDashboardComponent],
    providers: [
      provideRouter([]),
      { provide: AppointmentsService, useValue: appointments },
      { provide: PatientsService, useValue: patients },
      { provide: FinancesService, useValue: finances },
      { provide: AuthService, useValue: { currentUser: user } },
    ],
  });
  TestBed.overrideComponent(DoctorDashboardComponent, {
    set: { imports: [DecimalPipe, RouterLink, DetailDialogStub, WhatsappIconComponent] },
  });
  const fixture = TestBed.createComponent(DoctorDashboardComponent);
  if (options.cita) {
    fixture.componentRef.setInput('cita', options.cita);
  }
  return { fixture, appointments, patients, finances };
}

async function render(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

function text(fixture: ReturnType<typeof setup>['fixture']): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}


describe('DoctorDashboardComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('inicio', () => {
    it('saluda al doctor con su título y su primer nombre y muestra sus citas de hoy', async () => {
      const { fixture, appointments } = setup();
      await render(fixture);

      expect(text(fixture)).toContain('Dr. Ariel');
      // La jornada pide el día completo (sin filtrar por estado: también muestra "No asistió").
      const [filters] = (appointments.getAgenda.mock.calls as [{ status?: string; from: string; to: string }][])
        .map(([f]) => f)
        .filter((f) => !f.status);
      expect(filters).toBeDefined();
      // De hoy a mañana, en fechas de La Paz.
      expect(filters.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(filters.to).getTime() - new Date(filters.from).getTime()).toBe(
        24 * 60 * 60 * 1000,
      );
      expect(text(fixture)).toContain('Ana Pérez');
      expect(text(fixture)).toContain('+59170000000');
    });

    describe('KPIs (CLI-205)', () => {
      const kpiText = (fixture: ReturnType<typeof setup>['fixture']) =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll('.kpi')].map((k) =>
          (k.textContent ?? '').replace(/\s+/g, ' ').trim(),
        );

      it('ya no muestra las acciones rápidas', async () => {
        const { fixture } = setup();
        await render(fixture);

        expect(text(fixture)).not.toContain('Acciones rápidas');
        expect(text(fixture)).not.toContain('Nueva Consulta');
      });

      it('muestra citas de hoy, de los próximos 7 días, mis pacientes y saldo por cobrar', async () => {
        const { fixture, patients } = setup({
          balances: of([{ balance: 150.5 }, { balance: 0 }, { balance: 49.5 }]),
        });
        await render(fixture);

        const kpis = kpiText(fixture);
        expect(kpis[0]).toContain('1');
        expect(kpis[0]).toContain('Citas hoy');
        expect(kpis[1]).toContain('Citas en los próximos 7 días');
        expect(kpis[2]).toContain('3');
        expect(kpis[2]).toContain('Mis pacientes');
        expect(kpis[3]).toContain('Bs. 200.00');
        expect(kpis[3]).toContain('2 pacientes');
        expect(patients.getAll).toHaveBeenCalledWith('doc-1');
      });

      it('"Citas hoy" cuenta las mismas citas que la jornada y el saludo, también las ya atendidas', async () => {
        const { fixture } = setup({
          agenda: of([
            agendaItem({ id: 'a', status: 'attended' }),
            agendaItem({ id: 'b', status: 'no_show' }),
            agendaItem({ id: 'c' }),
            agendaItem({ id: 'd', status: 'cancelled' }),
          ]),
        });
        await render(fixture);

        expect(kpiText(fixture)[0]).toContain('3');
        expect(text(fixture)).toContain('3 citas hoy');
      });

      it('la KPI de la semana pide 7 días desde hoy', async () => {
        const { fixture, appointments } = setup();
        await render(fixture);

        const ranges = (appointments.getAgenda.mock.calls as [{ from: string; to: string }][]).map(
          ([f]) => (new Date(f.to).getTime() - new Date(f.from).getTime()) / 86_400_000,
        );
        expect(ranges).toContain(7);
      });

      it('si una KPI falla muestra un guion y las demás siguen', async () => {
        const { fixture } = setup({ balances: throwError(() => new Error('boom')) });
        await render(fixture);

        const kpis = kpiText(fixture);
        expect(kpis[3]).toContain('—');
        expect(kpis[2]).toContain('3');
      });
    });

    it('un invitado sin teléfono muestra un guion', async () => {
      const { fixture } = setup({
        agenda: of([
          agendaItem({
            patientFirstName: null,
            patientPhone: null,
            guestFirstName: 'Luis',
            guestPhone: null,
          }),
        ]),
      });
      await render(fixture);

      expect(text(fixture)).toContain('Luis');
      expect(
        (fixture.nativeElement as HTMLElement).querySelector('.schedule-item__phone')?.textContent,
      ).toBe('—');
    });

    it('usa el teléfono del invitado si no hay paciente registrado', async () => {
      const { fixture } = setup({
        agenda: of([
          agendaItem({
            patientFirstName: null,
            patientPhone: null,
            guestFirstName: 'Luis',
            guestPhone: '+59171111111',
          }),
        ]),
      });
      await render(fixture);

      expect(text(fixture)).toContain('+59171111111');
    });

    // CLI-267: la jornada del sillón.
    describe('jornada de hoy', () => {
      // 24/9/2026 a las 10:00 en Bolivia (14:00 UTC).
      const NOW = new Date('2026-09-24T14:00:00.000Z');
      const day = () => [
        agendaItem({ id: 'a', appointmentDatetime: '2026-09-24T12:30:00.000Z', durationMinutes: 60 }), // 08:30–09:30
        agendaItem({
          id: 'b',
          appointmentDatetime: '2026-09-24T13:45:00.000Z', // 09:45–10:30
          durationMinutes: 45,
          treatmentName: 'Endodoncia',
        }),
        agendaItem({ id: 'c', appointmentDatetime: '2026-09-24T15:30:00.000Z', durationMinutes: 30 }), // 11:30–12:00
        agendaItem({ id: 'd', appointmentDatetime: '2026-09-24T16:00:00.000Z', durationMinutes: 30 }), // 12:00–12:30
      ];
      const items = (fixture: ReturnType<typeof setup>['fixture']) =>
        [...(fixture.nativeElement as HTMLElement).querySelectorAll('.journey > li')];

      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(NOW);
      });

      it('marca la terminada, la de ahora y la siguiente, con el tratamiento y la duración', async () => {
        const { fixture } = setup({ agenda: of(day()) });
        await render(fixture);

        const rows = items(fixture).filter((r) => r.classList.contains('schedule-item'));
        expect(rows[0].classList).toContain('schedule-item--past');
        expect(rows[0].textContent).toContain('Terminada');
        expect(rows[1].classList).toContain('schedule-item--now');
        expect(rows[1].textContent).toContain('Ahora');
        expect(rows[1].textContent).toContain('Endodoncia');
        expect(rows[1].textContent).toContain('45 min');
        expect(rows[2].classList).toContain('schedule-item--next');
        expect(rows[2].textContent).toContain('Siguiente');
        // Solo una es "Siguiente"; sin tratamiento se lee como consulta.
        expect(rows[3].className).not.toMatch(/--next|--now|--past/);
        expect(rows[3].textContent).toContain('Consulta odontológica');
      });

      it('muestra los huecos libres de 15 minutos o más entre citas', async () => {
        const { fixture } = setup({ agenda: of(day()) });
        await render(fixture);

        const gaps = items(fixture).filter((r) => r.classList.contains('journey__gap'));
        // 09:30→09:45 (15 min) y 10:30→11:30 (1 h); 12:00→12:00 no es hueco.
        expect(
          gaps.map((g) => [
            g.querySelector('.journey__time')?.textContent?.trim(),
            g.querySelector('.journey__gap-label')?.textContent?.trim(),
          ]),
        ).toEqual([
          ['09:30', 'Libre · 15 min'],
          ['10:30', 'Libre · 1 h'],
        ]);
      });

      it('bajo el saludo dice cuántas citas tiene y a qué hora termina', async () => {
        const { fixture } = setup({ agenda: of(day()) });
        await render(fixture);

        expect(text(fixture)).toContain('4 citas hoy · terminas a las 12:30.');
      });

      it('mientras carga no dice que no hay citas', async () => {
        const { fixture } = setup({ agenda: NEVER });
        await render(fixture);

        expect((fixture.nativeElement as HTMLElement).querySelector('.journey--loading')).not.toBeNull();
        expect(text(fixture)).not.toContain('No hay citas programadas para hoy');
      });
    });

    it('si la agenda no carga, lo dice en vez de mostrar el día vacío (CLI-267)', async () => {
      const { fixture } = setup({ agenda: throwError(() => new Error('500')) });
      await render(fixture);

      expect(text(fixture)).toContain('No pudimos cargar tu agenda de hoy');
      expect(text(fixture)).not.toContain('No hay citas programadas para hoy');
    });

    it('una doctora con "Dra." en su nombre público no ve "Dr. Dra." (CLI-254)', async () => {
      const { fixture } = setup({ displayName: 'Dra. María López' });
      await render(fixture);

      expect(text(fixture)).toContain(', Dra. María');
      expect(text(fixture)).not.toContain('Dr. Dra.');
    });

    it('sin nombre cargado saluda como "Doctor"', async () => {
      const { fixture } = setup({ displayName: null });
      await render(fixture);

      expect(text(fixture)).toContain(', Doctor');
      expect(text(fixture)).not.toContain('Dr. Doctor');
    });

    it.each([
      [9, 'Buenos días'],
      [15, 'Buenas tardes'],
      [21, 'Buenas noches'],
    ])('a las %i h saluda con "%s"', async (hour, greeting) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 8, 24, hour, 0, 0));
      const { fixture } = setup();
      await render(fixture);

      expect(text(fixture)).toContain(greeting);
    });
  });

  describe('una cita se toca y abre su detalle', () => {
    it('tocar la tarjeta pone la cita en la URL', async () => {
      const { fixture } = setup();
      await render(fixture);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.schedule-item__open')!.click();

      expect(navigate).toHaveBeenCalledWith([], { queryParams: { cita: 'appt-1' } });
    });

    it('con ?cita= en la URL muestra la hoja de esa cita', async () => {
      const { fixture } = setup({ cita: 'appt-1' });
      await render(fixture);

      const dialog = fixture.debugElement.query(By.directive(DetailDialogStub)).componentInstance as DetailDialogStub;
      expect(dialog.appointment()?.id).toBe('appt-1');
    });

    it('una cita que no es de hoy no abre nada', async () => {
      const { fixture } = setup({ cita: 'otra' });
      await render(fixture);

      expect(fixture.debugElement.query(By.directive(DetailDialogStub))).toBeNull();
    });

    it('cerrar la hoja que se abrió aquí vuelve atrás; si llegó por enlace, limpia la URL', async () => {
      const { fixture } = setup({ cita: 'appt-1' });
      await render(fixture);
      const router = TestBed.inject(Router);
      const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);
      const dialog = () => fixture.debugElement.query(By.directive(DetailDialogStub)).componentInstance as DetailDialogStub;

      dialog().closed.emit();
      expect(navigate).toHaveBeenLastCalledWith([], { queryParams: { cita: null }, replaceUrl: true });
      expect(back).not.toHaveBeenCalled();

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.schedule-item__open')!.click();
      dialog().closed.emit();
      expect(back).toHaveBeenCalled();
    });

    it('registrar tratamiento y reprogramar llevan a su pantalla', async () => {
      const { fixture } = setup({ cita: 'appt-1' });
      await render(fixture);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const dialog = fixture.debugElement.query(By.directive(DetailDialogStub)).componentInstance as DetailDialogStub;

      dialog.registerTreatment.emit('patient-1');
      dialog.reschedule.emit(agendaItem());

      expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-1', 'tratamiento']);
      expect(navigate).toHaveBeenCalledWith(['/dashboard/agenda'], { queryParams: { reprogramar: 'appt-1' } });
    });

    it('cancelar avisa, cierra la hoja y recarga la jornada', async () => {
      const { fixture, appointments } = setup({ cita: 'appt-1' });
      await render(fixture);
      vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const show = vi.spyOn(TestBed.inject(ToastService), 'show');
      const calls = appointments.getAgenda.mock.calls.length;
      const dialog = fixture.debugElement.query(By.directive(DetailDialogStub)).componentInstance as DetailDialogStub;

      dialog.cancelled.emit();

      expect(show).toHaveBeenCalledWith('Cita cancelada. El horario quedó libre.');
      expect(appointments.getAgenda.mock.calls.length).toBe(calls + 1);
    });

    it('marcar "No asistió" se ve en la jornada sin recargar', async () => {
      const { fixture } = setup({ cita: 'appt-1' });
      await render(fixture);
      const dialog = fixture.debugElement.query(By.directive(DetailDialogStub)).componentInstance as DetailDialogStub;

      dialog.attendanceChanged.emit(agendaItem({ status: 'no_show' }));
      fixture.detectChanges();

      expect((fixture.nativeElement as HTMLElement).querySelector('.schedule-item__tag')?.textContent).toContain('No asistió');
    });
  });

  describe('contacto y cifras', () => {
    it('la cita siguiente ofrece llamar y escribir por WhatsApp sin abrir nada', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-09-24T12:00:00.000Z'));
      const { fixture } = setup();
      await render(fixture);

      const buttons = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.schedule-item__contact-btn')];
      expect(buttons.map((b) => b.textContent?.trim())).toEqual([expect.stringContaining('Llamar'), expect.stringContaining('WhatsApp')]);
      expect(buttons[0].getAttribute('href')).toBe('tel:+59170000000');
      expect(decodeURIComponent(buttons[1].href)).toContain('Hola Ana, te escribimos de la Clínica Guizada Aliaga por tu cita de hoy a las 09:30.');
    });

    it('cada cifra lleva a la lista que la explica', async () => {
      const { fixture } = setup();
      await render(fixture);

      const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.kpi__link')].map((a) =>
        a.getAttribute('href'),
      );
      expect(links).toEqual(['/dashboard/agenda', '/dashboard/pacientes?mios=1', '/dashboard/finanzas']);
    });
  });
});
