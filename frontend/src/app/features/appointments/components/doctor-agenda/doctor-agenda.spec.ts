import { provideTranslateService } from '@ngx-translate/core';
import { provideRouter, Router } from '@angular/router';
import { Location } from '@angular/common';
import type { PatientWithUser } from '../../../patients/models/patient.model';
import { signal } from '@angular/core';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Subject, of, throwError, type Observable } from 'rxjs';
import { DoctorAgendaComponent } from './doctor-agenda';
import type { NewPatientSlot } from '../book-appointment-dialog/book-appointment-dialog';
import { AppointmentsService } from '../../services/appointments.service';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../models/appointment.model';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { PatientWizardComponent } from '../../../patients/components/patient-wizard/patient-wizard';
import { UNSAVED_CHANGES_MESSAGE } from '../../../../core/guards/unsaved-changes.guard';
import { TreatmentsService } from '../../../treatments/services/treatments.service';
import { DiagnosesService } from '../../../diagnoses/services/diagnoses.service';
import { MedicalConditionsService } from '../../../medical-conditions/services/medical-conditions.service';
import { QuotesService } from '../../../quotes/services/quotes.service';
import { ViewportService } from '../../../../shared/services/viewport.service';
import { AgendaDayStripComponent } from '../agenda-day-strip/agenda-day-strip';
import { addDays, clinicToday, mondayOf } from '../../../../shared/utils/clinic-date.util';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';

// 14:00 UTC = 10:00 en La Paz (UTC-4) — dentro de la grilla (9:00–24:00).
// El día calendario se toma de "hoy" en La Paz (now - 4h), no de "hoy" en
// UTC: entre las 00:00 y 03:59 UTC la fecha UTC ya es mañana en La Paz, y un
// domingo eso cae en la semana siguiente, fuera de la vista.
function todayAtLaPazMorning(): string {
  const laPazNow = new Date(Date.now() - 4 * 60 * 60 * 1000);
  return new Date(
    Date.UTC(laPazNow.getUTCFullYear(), laPazNow.getUTCMonth(), laPazNow.getUTCDate(), 14, 0, 0),
  ).toISOString();
}

function fakeAppointment(overrides: Partial<AppointmentAgendaItem> = {}): AppointmentAgendaItem {
  return {
    id: 'appt-1',
    appointmentDatetime: todayAtLaPazMorning(),
    status: 'confirmed',
    patientId: 'patient-1',
    patientFirstName: 'Juana',
    patientLastNamePaternal: 'Perez',
    patientPhone: '70011122',
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doctor-a',
    doctorName: 'Dr. Saul',
    doctorColor: '#2563eb',
    durationMinutes: 30,
    source: 'public_web',
    treatmentId: null,
    treatmentName: null,
    notes: null,
    cancelledAt: null,
    ...overrides,
  };
}

// CLI-208: la agenda pide aparte las "No asistió" — en estos tests no hay ninguna.
function agendaOf(appointments: AppointmentAgendaItem[]) {
  return (filters?: { status?: string }) => of(filters?.status === 'no_show' ? [] : appointments);
}

/** Cuántas veces se cargó la agenda (cada carga pide confirmadas y "No asistió"). */
function agendaLoads(service: { getAgenda: { mock: { calls: unknown[][] } } }): number {
  return service.getAgenda.mock.calls.filter(
    (call) => (call[0] as { status?: string } | undefined)?.status === 'confirmed',
  ).length;
}

function setup(
  appointments: AppointmentAgendaItem[] = [fakeAppointment()],
  schedule: DoctorScheduleBlock[] = [],
  timeBlocks: TimeBlock[] = [],
  mobile = false,
  getById: (id: string) => Observable<PatientWithUser> = () => of({} as PatientWithUser),
) {
  const appointmentsService = {
    getAgenda: vi.fn(agendaOf(appointments)),
    getMySchedule: vi.fn().mockReturnValue(of(schedule)),
    createByDoctor: vi.fn(),
    getTimeBlocks: vi.fn().mockReturnValue(of(timeBlocks)),
  };
  TestBed.configureTestingModule({
    imports: [DoctorAgendaComponent],
    providers: [
      provideRouter([]),
      { provide: AppointmentsService, useValue: appointmentsService },
      // El modal de "Agendar cita" (CLI-150) carga pacientes y tratamientos.
      {
        provide: PatientsService,
        useValue: {
          getAll: () => of([]),
          getRecentlyTreatedIds: () => of([]),
          getCurrentDentalExam: () => of({ id: 'exam-1', recordedAt: '2026-09-01T14:00:00Z', findings: [] }),
          getById: vi.fn(getById),
        },
      },
      {
        provide: TreatmentsService,
        useValue: {
          getAll: () => of([]),
          getFrequentIds: () => of([]),
          getToothProcedures: () => of([]),
        },
      },
      // El registro de tratamientos (abierto desde el detalle del turno).
      { provide: DiagnosesService, useValue: { getCatalog: () => of([]), getFrequentCodes: () => of([]) } },
      // La ficha del paciente nuevo que llegó sin cita (CLI-264).
      { provide: MedicalConditionsService, useValue: { getCatalog: () => of([]) } },
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: QuotesService, useValue: { getByPatient: () => of([]) } },
      // El doctor logueado — en la agenda común solo sus turnos abren el detalle.
      { provide: AuthService, useValue: { currentUser: signal({ id: 'doctor-a' }) } },
      // CLI-248: el ancho de pantalla decide entre la semana y la vista de un día.
      {
        provide: ViewportService,
        useValue: { isMobile: signal(mobile), isCompact: signal(mobile) },
      },
    ],
  });
  const fixture = TestBed.createComponent(DoctorAgendaComponent);
  return { fixture, appointmentsService };
}

async function settle(fixture: ComponentFixture<DoctorAgendaComponent>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('DoctorAgendaComponent', () => {
  describe('horarios reservados (CLI-195)', () => {
    function blockToday(startHour: number, endHour: number): TimeBlock {
      const day = todayAtLaPazMorning().slice(0, 10);
      const iso = (h: number) =>
        new Date(`${day}T${String(h).padStart(2, '0')}:00:00-04:00`).toISOString();
      return {
        id: 'block-1',
        doctorId: 'doctor-a',
        startsAt: iso(startHour),
        endsAt: iso(endHour),
        reason: 'Curso',
      };
    }

    it('carga los horarios reservados de la semana y los dibuja con su motivo', async () => {
      const { fixture, appointmentsService } = setup([], [], [blockToday(15, 17)]);
      await settle(fixture);

      expect(appointmentsService.getTimeBlocks).toHaveBeenCalled();
      const blocks = fixture.nativeElement.querySelectorAll('.agenda-block');
      expect(blocks).toHaveLength(1);
      expect(blocks[0].textContent).toContain('Curso');
    });

    it('un horario reservado no se puede clickear para agendar', async () => {
      // Hora fija (miércoles 09:00 en La Paz): de noche todas las celdas de
      // hoy ya pasaron y no son clickeables, así que reservar el día entero
      // no bajaba nada y el test fallaba cada noche. Solo se fija Date.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date('2026-10-07T13:00:00Z'));
      onTestFinished(() => {
        vi.useRealTimers();
      });
      const day = todayAtLaPazMorning().slice(0, 10);
      const free = setup([], [], []);
      await settle(free.fixture);
      const freeCells = free.fixture.nativeElement.querySelectorAll(
        '.agenda-cell:not(.agenda-cell--static)',
      ).length;
      TestBed.resetTestingModule();

      const { fixture } = setup([], [], [blockToday(0, 24)]);
      await settle(fixture);
      const cells = fixture.nativeElement.querySelectorAll(
        '.agenda-cell:not(.agenda-cell--static)',
      );

      expect(day).toBeTruthy();
      expect(cells.length).toBeLessThan(freeCells);
    });

    it('no pide los horarios reservados en la agenda de otro doctor (vista del admin)', async () => {
      const { fixture, appointmentsService } = setup();
      fixture.componentRef.setInput('doctorId', 'doctor-9');
      await settle(fixture);

      expect(appointmentsService.getTimeBlocks).not.toHaveBeenCalled();
    });

    it('"Reservar horario" abre el diálogo y al reservar recarga la agenda', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);
      const loads = agendaLoads(appointmentsService);

      (fixture.nativeElement.querySelector('.agenda__block-btn') as HTMLButtonElement).click();
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('app-time-block-dialog')).not.toBeNull();

      fixture.debugElement
        .query((d) => d.name === 'app-time-block-dialog')
        .triggerEventHandler('saved', {});
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('app-time-block-dialog')).toBeNull();
      expect(agendaLoads(appointmentsService)).toBe(loads + 1);
    });
  });

  it('loads its own agenda (no doctorId) by default', async () => {
    const { fixture, appointmentsService } = setup();
    await settle(fixture);

    expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmed', doctorId: undefined }),
    );
  });

  it('requests the given doctor agenda when doctorId is set (CLI-64, admin view)', async () => {
    const { fixture, appointmentsService } = setup();
    fixture.componentRef.setInput('doctorId', 'doctor-9');
    await settle(fixture);

    expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
      expect.objectContaining({ doctorId: 'doctor-9' }),
    );
  });

  it('reloads when doctorId changes without remounting the component', async () => {
    const { fixture, appointmentsService } = setup();
    await settle(fixture);
    appointmentsService.getAgenda.mockClear();

    fixture.componentRef.setInput('doctorId', 'doctor-9');
    await settle(fixture);

    expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
      expect.objectContaining({ doctorId: 'doctor-9' }),
    );
  });

  // CLI-151: el click abre el detalle del turno; el tratamiento se registra desde ahí.
  // Renderiza el registro de tratamientos completo: con coverage en el runner del CI
  // pasa los 5 s por defecto (CLI-212), así que tiene su propio margen.
  it('opens the appointment detail from a slot, and the treatment registration from it', async () => {
    const { fixture } = setup();
    await settle(fixture);

    const slot = fixture.nativeElement.querySelector('.agenda-slot') as HTMLButtonElement;
    expect(slot).toBeTruthy();
    slot.click();
    await settle(fixture);
    expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeTruthy();

    await fixture.whenStable();
    fixture.detectChanges();
    const registerTreatment = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
        '.detail-modal__btn',
      ),
    ].find((b) => b.textContent?.includes('Registrar tratamiento'))!;
    registerTreatment.click();
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('app-register-treatment')).toBeTruthy();
  }, 20_000);

  it('does not open the patient history from a slot when readOnly is true', async () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('readOnly', true);
    await settle(fixture);

    const slot = fixture.nativeElement.querySelector('.agenda-slot') as HTMLButtonElement;
    expect(slot).toBeTruthy();
    slot.click();
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('app-register-treatment')).toBeFalsy();
    expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeFalsy();
  });

  it('shows a generic "Agenda" title in read-only mode instead of "Mi agenda"', async () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('readOnly', true);
    await settle(fixture);

    expect(fixture.nativeElement.querySelector('.page-header__title')?.textContent).toContain(
      'Agenda',
    );
    expect(fixture.nativeElement.querySelector('.page-header__title')?.textContent).not.toContain(
      'Mi agenda',
    );
  });

  describe('agenda común (CLI-110)', () => {
    function scopeButton(
      fixture: ComponentFixture<DoctorAgendaComponent>,
      label: string,
    ): HTMLButtonElement {
      return [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          '.agenda__scope-btn',
        ),
      ].find((b) => b.textContent?.includes(label))!;
    }

    it('el toggle "Agenda común" pide la agenda con scope=all', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      scopeButton(fixture, 'Agenda común').click();
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'all' }),
      );
      expect(fixture.nativeElement.querySelector('.page-header__title')?.textContent).toContain(
        'Agenda común',
      );
    });

    it('pinta cada turno con el color de su doctor y muestra la leyenda', async () => {
      const { fixture } = setup([
        fakeAppointment({ id: 'a-1' }),
        fakeAppointment({
          id: 'a-2',
          doctorId: 'doctor-b',
          doctorName: 'Dra. Marylu',
          doctorColor: '#db2777',
        }),
      ]);
      await settle(fixture);
      scopeButton(fixture, 'Agenda común').click();
      await settle(fixture);

      const slots = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.agenda-slot'),
      ];
      expect(slots.map((s) => s.style.getPropertyValue('--slot-color'))).toEqual([
        '#2563eb',
        '#db2777',
      ]);
      const legend = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll('.agenda__legend-item'),
      ].map((i) => i.textContent?.trim());
      expect(legend).toEqual(['Dr. Saul', 'Dra. Marylu']);
    });

    it('dos turnos a la misma hora van en carriles distintos, lado a lado', async () => {
      const { fixture } = setup([
        fakeAppointment({ id: 'a-1' }),
        fakeAppointment({ id: 'a-2', doctorId: 'doctor-b', doctorColor: '#db2777' }),
      ]);
      await settle(fixture);

      const [first, second] = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.agenda-slot'),
      ];
      expect(first.style.left).not.toBe(second.style.left);
      expect(first.style.width).toContain('0.5');
    });

    it('un turno de otro doctor en la agenda común no abre el detalle ni el registro', async () => {
      const { fixture } = setup([fakeAppointment({ doctorId: 'doctor-b' })]);
      await settle(fixture);
      scopeButton(fixture, 'Agenda común').click();
      await settle(fixture);

      (fixture.nativeElement.querySelector('.agenda-slot') as HTMLButtonElement).click();
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('app-register-treatment')).toBeFalsy();
      expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeFalsy();
    });

    it('con allDoctors (panel de admin) usa la agenda común sin mostrar el toggle', async () => {
      const { fixture, appointmentsService } = setup();
      fixture.componentRef.setInput('readOnly', true);
      fixture.componentRef.setInput('allDoctors', true);
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ scope: 'all' }),
      );
      expect(fixture.nativeElement.querySelector('.agenda__scope')).toBeFalsy();
      expect(fixture.nativeElement.querySelector('h1')?.textContent).toContain('Agenda');
    });
  });

  // CLI-192: la grilla cubre las 24 horas y arranca en las 09:00.
  describe('grilla de 24 horas (CLI-192)', () => {
    type Grid = {
      visibleDates: () => string[];
      cellsFor: (date: string) => { minutes: number }[];
      hourMarks: { label: string; offset: number }[];
      gridHeightPx: number;
      defaultScrollPx: number;
    };
    const grid = (fixture: ComponentFixture<DoctorAgendaComponent>) =>
      fixture.componentInstance as unknown as Grid;

    it('tiene una celda por cada media hora del día, de 00:00 a 23:30', async () => {
      const { fixture } = setup([], [{ weekday: 1, start: '08:00', end: '12:00' }]);
      await settle(fixture);

      const cells = grid(fixture).cellsFor(grid(fixture).visibleDates()[0]);
      expect(cells).toHaveLength(48);
      expect(cells[0].minutes).toBe(0);
      expect(cells.at(-1)?.minutes).toBe(23 * 60 + 30);
    });

    it('las marcas de hora van de 0:00 a 24:00', async () => {
      const { fixture } = setup([]);
      await settle(fixture);

      const marks = grid(fixture).hourMarks;
      expect(marks[0].label).toBe('0:00');
      expect(marks.at(-1)?.label).toBe('24:00');
      expect(marks).toHaveLength(25);
      expect(grid(fixture).gridHeightPx).toBe(48 * 40);
    });

    it('al abrir, el scroll de la grilla y de los paneles de fin de semana queda en las 09:00', async () => {
      const { fixture } = setup([]);
      await settle(fixture);
      await fixture.whenStable();
      fixture.detectChanges();

      const root = fixture.nativeElement as HTMLElement;
      const gridEl = root.querySelector<HTMLElement>('.agenda-grid')!;
      // 9 horas × 2 franjas × 40 px: la hora por defecto queda bajo el encabezado fijo.
      expect(grid(fixture).defaultScrollPx).toBe(720);
      // En el navegador de pruebas el elemento puede no tener alto para scrollear,
      // así que se comprueba lo asignado cuando hay espacio, o el valor calculado.
      expect(gridEl.scrollTop === 720 || gridEl.scrollHeight <= gridEl.clientHeight).toBe(true);
    });

    it('una cita de madrugada o de la noche aparece en su hora (antes se filtraba)', async () => {
      const { fixture, appointmentsService } = setup([]);
      await settle(fixture);
      const monday = grid(fixture).visibleDates()[0];
      const nextMonday = new Date(Date.parse(`${monday}T12:00:00Z`) + 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const at = (hhmm: string) => new Date(`${nextMonday}T${hhmm}:00-04:00`).toISOString();
      appointmentsService.getAgenda.mockImplementation(
        agendaOf([
          fakeAppointment({ id: 'madrugada', appointmentDatetime: at('03:00') }),
          fakeAppointment({ id: 'noche', appointmentDatetime: at('23:00') }),
        ]),
      );

      (
        fixture.nativeElement.querySelector('[aria-label="Semana siguiente"]') as HTMLButtonElement
      ).click();
      await settle(fixture);

      const slots = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.agenda-slot')];
      expect(slots).toHaveLength(2);
      // 03:00 → franja 6 (de 0), 23:00 → franja 46: 40 px por franja.
      const tops = slots.map((s) => parseFloat((s as HTMLElement).style.top)).sort((x, y) => x - y);
      expect(tops).toEqual([6 * 40, 46 * 40]);
    });
  });

  // CLI-150: agendar haciendo click sobre un horario de "Mi agenda".
  describe('agendar desde la grilla', () => {
    type Internals = {
      visibleDates: () => string[];
      cellsFor: (date: string) => { minutes: number; bookable: boolean; offHours: boolean }[];
      bookingSlot: () => { date: string; minutes: number } | null;
      notice: () => string | null;
      onBooked: (created: AppointmentAgendaItem) => void;
    };
    const internals = (fixture: ComponentFixture<DoctorAgendaComponent>) =>
      fixture.componentInstance as unknown as Internals;

    // La semana siguiente siempre es futura entera — no depende de la hora en que corre el test.
    async function nextWeek(fixture: ComponentFixture<DoctorAgendaComponent>): Promise<void> {
      (
        fixture.nativeElement.querySelector('[aria-label="Semana siguiente"]') as HTMLButtonElement
      ).click();
      await settle(fixture);
    }

    const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-04:00`).toISOString();

    it('click en una franja libre abre el modal con ese día y esa hora', async () => {
      const { fixture } = setup([]);
      await settle(fixture);
      await nextWeek(fixture);

      // La grilla es de 24 horas (CLI-192): ya no es la primera celda del día.
      const cell = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          'button.agenda-cell',
        ),
      ].find((c) => c.getAttribute('aria-label')?.includes('a las 09:00'))!;
      expect(cell).toBeTruthy();
      cell.click();
      await settle(fixture);

      expect(internals(fixture).bookingSlot()).toEqual({
        date: internals(fixture).visibleDates()[0],
        minutes: 9 * 60,
      });
      expect(fixture.nativeElement.querySelector('app-book-appointment-dialog')).toBeTruthy();
    });

    // CLI-194: el modal recibe las demás citas del día para avisar si la nueva las pisa.
    it('pasa al modal las demás citas del día como intervalos, sin contar la que se reprograma', async () => {
      const { fixture, appointmentsService } = setup([]);
      await settle(fixture);
      const monday = internals(fixture).visibleDates()[0];
      const nextMonday = new Date(Date.parse(`${monday}T12:00:00Z`) + 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      appointmentsService.getAgenda.mockImplementation(
        agendaOf([
          fakeAppointment({
            id: 'a',
            appointmentDatetime: at(nextMonday, '09:45'),
            durationMinutes: 75,
          }),
          fakeAppointment({
            id: 'b',
            appointmentDatetime: at(nextMonday, '14:00'),
            durationMinutes: 30,
          }),
        ]),
      );
      await nextWeek(fixture);
      type Busy = { busyIntervals: () => { start: number; end: number }[] };
      const slotCell = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          'button.agenda-cell',
        ),
      ].find((c) => c.getAttribute('aria-label')?.includes('a las 12:00'));
      slotCell?.click();
      await settle(fixture);

      const intervals = (fixture.componentInstance as unknown as Busy).busyIntervals();
      expect(intervals).toEqual([
        { start: 9 * 60 + 45, end: 11 * 60 },
        { start: 14 * 60, end: 14 * 60 + 30 },
      ]);
    });

    it('las franjas ocupadas por una cita (según su duración) no se pueden agendar', async () => {
      const { fixture, appointmentsService } = setup([]);
      await settle(fixture);
      const monday = internals(fixture).visibleDates()[0];
      const nextMonday = new Date(Date.parse(`${monday}T12:00:00Z`) + 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      appointmentsService.getAgenda.mockImplementation(
        agendaOf([
          fakeAppointment({ appointmentDatetime: at(nextMonday, '10:00'), durationMinutes: 60 }),
        ]),
      );
      await nextWeek(fixture);

      const cells = internals(fixture).cellsFor(nextMonday);
      const byMinutes = (m: number) => cells.find((c) => c.minutes === m)!;
      expect(byMinutes(9 * 60 + 30).bookable).toBe(true);
      expect(byMinutes(10 * 60).bookable).toBe(false);
      expect(byMinutes(10 * 60 + 30).bookable).toBe(false);
      expect(byMinutes(11 * 60).bookable).toBe(true);
    });

    it('dibuja cada turno con el alto de su duración', async () => {
      const { fixture } = setup([fakeAppointment({ durationMinutes: 90 })]);
      await settle(fixture);

      const slot = fixture.nativeElement.querySelector('.agenda-slot') as HTMLElement;
      expect(slot.style.height).toBe('120px');
    });

    it('en semanas pasadas no hay franjas para agendar', async () => {
      const { fixture } = setup([]);
      await settle(fixture);
      (
        fixture.nativeElement.querySelector('[aria-label="Semana anterior"]') as HTMLButtonElement
      ).click();
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('button.agenda-cell')).toBeFalsy();
    });

    // CLI-264: el paciente que llega sin cita.
    describe('paciente sin cita', () => {
      type WalkIn = {
        cellsFor: (date: string) => { minutes: number; bookable: boolean; walkIn: boolean }[];
        onBookSlot: (date: string, cell: { minutes: number; bookable: boolean; walkIn: boolean }) => void;
        bookingWalkIn: () => boolean;
        onNewPatient: (choice: NewPatientSlot) => void;
        walkInDraft: () => unknown;
        onWalkInRegistered: (patientId: string | null) => Promise<void>;
        detailAppointment: () => AppointmentAgendaItem | null;
      };
      const walk = (fixture: ComponentFixture<DoctorAgendaComponent>) =>
        fixture.componentInstance as unknown as WalkIn;
      // Miércoles 07/10/2026, 15:00 en La Paz. Solo se fija Date.
      const TODAY = '2026-10-07';
      const PREFILL = { firstName: 'Lucía', lastNamePaternal: 'Vargas', phone: '', emergencyContactPhone: '' };
      function atWednesday3pm(): void {
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(`${TODAY}T15:00:00-04:00`));
        onTestFinished(() => {
          vi.useRealTimers();
        });
      }

      it('las franjas libres de hoy que ya empezaron se pueden tocar, solo como "sin cita"', async () => {
        atWednesday3pm();
        const { fixture } = setup([]);
        await settle(fixture);

        const today = walk(fixture).cellsFor(TODAY);
        expect(today.find((c) => c.minutes === 9 * 60)).toMatchObject({ bookable: true, walkIn: true });
        expect(today.find((c) => c.minutes === 16 * 60)).toMatchObject({ bookable: true, walkIn: false });
        // Un día anterior sigue cerrado.
        const tuesday = walk(fixture).cellsFor('2026-10-06');
        expect(tuesday.find((c) => c.minutes === 9 * 60)!.bookable).toBe(false);

        walk(fixture).onBookSlot(TODAY, today.find((c) => c.minutes === 9 * 60)!);
        expect(walk(fixture).bookingWalkIn()).toBe(true);
      });

      it('al terminar la ficha del paciente nuevo, le crea la cita en ese horario y la abre', async () => {
        atWednesday3pm();
        const { fixture, appointmentsService } = setup([]);
        await settle(fixture);
        const created = fakeAppointment({ id: 'appt-walkin', patientId: 'nuevo' });
        appointmentsService.createByDoctor.mockReturnValue(of(created));
        const nine = walk(fixture).cellsFor(TODAY).find((c) => c.minutes === 9 * 60)!;
        walk(fixture).onBookSlot(TODAY, nine);
        walk(fixture).onNewPatient({ minutes: 9 * 60, durationMinutes: 45, prefill: PREFILL });
        await settle(fixture);
        const root = fixture.nativeElement as HTMLElement;
        expect(root.querySelector('app-patient-wizard')).not.toBeNull();
        expect(root.querySelector<HTMLInputElement>('#firstName')!.value).toBe('Lucía');

        await walk(fixture).onWalkInRegistered('nuevo');

        expect(appointmentsService.createByDoctor).toHaveBeenCalledWith({
          patientId: 'nuevo',
          appointmentDatetime: `${TODAY}T09:00:00-04:00`,
          durationMinutes: 45,
          walkIn: true,
        });
        expect(walk(fixture).detailAppointment()?.id).toBe('appt-walkin');
        expect(walk(fixture).walkInDraft()).toBeNull();
      });

      it('si se cancela la ficha, no se crea ninguna cita', async () => {
        atWednesday3pm();
        const { fixture, appointmentsService } = setup([]);
        await settle(fixture);
        walk(fixture).onBookSlot(TODAY, walk(fixture).cellsFor(TODAY).find((c) => c.minutes === 9 * 60)!);
        walk(fixture).onNewPatient({ minutes: 9 * 60, durationMinutes: 30, prefill: PREFILL });

        await walk(fixture).onWalkInRegistered(null);

        expect(appointmentsService.createByDoctor).not.toHaveBeenCalled();
      });

      /** Con la ficha del paciente nuevo abierta encima de la agenda. */
      async function openWizard() {
        atWednesday3pm();
        const { fixture } = setup([]);
        await settle(fixture);
        walk(fixture).onBookSlot(TODAY, walk(fixture).cellsFor(TODAY).find((c) => c.minutes === 9 * 60)!);
        walk(fixture).onNewPatient({ minutes: 9 * 60, durationMinutes: 30, prefill: PREFILL });
        await settle(fixture);
        const root = fixture.nativeElement as HTMLElement;
        const back = () => root.querySelector<HTMLButtonElement>('app-patient-wizard app-page-header button')!.click();
        return { fixture, root, back };
      }

      it('volver sin haber escrito nada no pregunta', async () => {
        const { fixture, back } = await openWizard();
        const confirm = vi.spyOn(globalThis, 'confirm');

        back();

        expect(confirm).not.toHaveBeenCalled();
        expect(walk(fixture).walkInDraft()).toBeNull();
        expect(fixture.componentInstance.unsavedChangesMessage()).toBe(UNSAVED_CHANGES_MESSAGE);
        confirm.mockRestore();
      });

      it('volver con algo escrito pregunta antes, y respeta la respuesta', async () => {
        const { fixture, root, back } = await openWizard();
        const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
        root.querySelector('#firstName')!.dispatchEvent(new Event('input', { bubbles: true }));
        expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

        back();
        expect(walk(fixture).walkInDraft()).not.toBeNull();
        back();
        expect(walk(fixture).walkInDraft()).toBeNull();
        expect(confirm.mock.calls).toEqual([[UNSAVED_CHANGES_MESSAGE], [UNSAVED_CHANGES_MESSAGE]]);
        confirm.mockRestore();
      });

      it('si la ficha ya se había guardado, avisa que la cita no quedó', async () => {
        const { fixture, root, back } = await openWizard();
        fixture.debugElement.query(By.directive(PatientWizardComponent)).componentInstance.patientCreated.emit('nuevo');

        back();
        await settle(fixture);

        expect(root.textContent).toContain('La ficha quedó registrada, pero la cita no.');
      });
    });

    it('sombrea lo que queda fuera del horario de atención', async () => {
      const { fixture, appointmentsService } = setup(
        [],
        [{ weekday: 1, start: '09:00', end: '12:00' }],
      );
      await settle(fixture);
      await nextWeek(fixture);

      expect(appointmentsService.getMySchedule).toHaveBeenCalled();
      const cells = internals(fixture).cellsFor(internals(fixture).visibleDates()[0]);
      expect(cells.find((c) => c.minutes === 9 * 60)!.offHours).toBe(false);
      expect(cells.find((c) => c.minutes === 15 * 60)!.offHours).toBe(true);
    });

    describe('libre y fuera del horario', () => {
      const SPLIT_MONDAY: DoctorScheduleBlock[] = [
        { weekday: 1, start: '09:00', end: '12:00' },
        { weekday: 1, start: '15:00', end: '18:00' },
      ];
      it('lo de fuera del horario queda en blanco, sin rótulos a la vista', async () => {
        const { fixture } = setup([], SPLIT_MONDAY);
        await settle(fixture);
        await nextWeek(fixture);
        const grid = (fixture.nativeElement as HTMLElement).querySelector('.agenda-grid')!;

        expect(grid.textContent).not.toContain('Pausa');
        expect(grid.textContent).not.toContain('Fuera de horario');
      });

      it('las franjas libres del horario van pintadas; las de fuera no, y lo dicen al lector de pantalla', async () => {
        const { fixture } = setup([], SPLIT_MONDAY);
        await settle(fixture);
        await nextWeek(fixture);
        const cells = [
          ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
            'button.agenda-cell',
          ),
        ];
        const open = cells.filter((cell) => cell.classList.contains('agenda-cell--open'));
        const off = cells.filter((cell) => !cell.classList.contains('agenda-cell--open'));

        // Lunes de 09:00 a 12:00 y de 15:00 a 18:00: doce medias horas.
        expect(open).toHaveLength(12);
        expect(open.every((cell) => !cell.getAttribute('aria-label')!.includes('fuera'))).toBe(true);
        expect(off.length).toBeGreaterThan(0);
        expect(
          off.every((cell) => cell.getAttribute('aria-label')!.endsWith(', fuera de tu horario')),
        ).toBe(true);
      });
    });

    describe('?hora= (desde el Inicio)', () => {
      // Dentro de ocho días, en La Paz: siempre futuro y siempre en una semana cargable.
      const futureDay = () =>
        new Date(Date.now() - 4 * 60 * 60 * 1000 + 8 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      it('abre el formulario de agendar en esa franja apenas carga la agenda', async () => {
        const { fixture } = setup([]);
        const day = futureDay();
        fixture.componentRef.setInput('dia', day);
        fixture.componentRef.setInput('hora', '10:00');
        await settle(fixture);

        expect(internals(fixture).bookingSlot()).toEqual({ date: day, minutes: 600 });
        expect(internals(fixture).notice()).toBeNull();
      });

      it('si la franja ya está ocupada, avisa y no abre el formulario', async () => {
        const day = futureDay();
        const { fixture } = setup([fakeAppointment({ appointmentDatetime: at(day, '10:00') })]);
        fixture.componentRef.setInput('dia', day);
        fixture.componentRef.setInput('hora', '10:00');
        await settle(fixture);

        expect(internals(fixture).bookingSlot()).toBeNull();
        expect(internals(fixture).notice()).toBe('Ese horario ya no está libre. Elige otro en la agenda.');
      });

      it('una hora mal escrita no abre nada', async () => {
        const { fixture } = setup([]);
        fixture.componentRef.setInput('dia', futureDay());
        fixture.componentRef.setInput('hora', '10');
        await settle(fixture);

        expect(internals(fixture).bookingSlot()).toBeNull();
        expect(internals(fixture).notice()).toBeNull();
      });
    });

    it('no se agenda en la agenda común', async () => {
      const { fixture } = setup([]);
      await settle(fixture);
      [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          '.agenda__scope-btn',
        ),
      ]
        .find((b) => b.textContent?.includes('Agenda común'))!
        .click();
      await settle(fixture);
      await nextWeek(fixture);

      expect(fixture.nativeElement.querySelector('button.agenda-cell')).toBeFalsy();
    });

    it('no se agenda en la vista de solo lectura del admin', async () => {
      const { fixture, appointmentsService } = setup([]);
      fixture.componentRef.setInput('readOnly', true);
      fixture.componentRef.setInput('doctorId', 'doctor-9');
      await settle(fixture);
      await nextWeek(fixture);

      expect(fixture.nativeElement.querySelector('button.agenda-cell')).toBeFalsy();
      expect(appointmentsService.getMySchedule).not.toHaveBeenCalled();
    });

    it('al agendar cierra el modal, avisa y recarga la semana', async () => {
      const { fixture, appointmentsService } = setup([]);
      await settle(fixture);
      await nextWeek(fixture);
      (fixture.nativeElement.querySelector('button.agenda-cell') as HTMLButtonElement).click();
      await settle(fixture);
      const loads = agendaLoads(appointmentsService);

      internals(fixture).onBooked(fakeAppointment({ source: 'doctor' }));
      await settle(fixture);

      expect(internals(fixture).bookingSlot()).toBeNull();
      expect(internals(fixture).notice()).toContain('Cita agendada: Juana Perez');
      expect(agendaLoads(appointmentsService)).toBe(loads + 1);
    });
  });

  // CLI-151: reprogramar y cancelar desde el detalle.
  describe('reprogramar y cancelar', () => {
    type Internals = {
      visibleDates: () => string[];
      cellsFor: (date: string) => { minutes: number; bookable: boolean }[];
      bookingSlot: () => { date: string; minutes: number } | null;
      rescheduling: () => AppointmentAgendaItem | null;
      detailAppointment: () => AppointmentAgendaItem | null;
      notice: () => string | null;
      scope: () => string;
      onStartReschedule: (a: AppointmentAgendaItem) => void;
      onBooked: (a: AppointmentAgendaItem) => void;
      onCancelled: (a: AppointmentAgendaItem) => void;
      onAttendanceChanged: (a: AppointmentAgendaItem) => void;
      onEscape: () => void;
    };
    const internals = (fixture: ComponentFixture<DoctorAgendaComponent>) =>
      fixture.componentInstance as unknown as Internals;

    function nextMondayOf(monday: string): string {
      return new Date(Date.parse(`${monday}T12:00:00Z`) + 7 * 86_400_000)
        .toISOString()
        .slice(0, 10);
    }

    async function withAppointmentNextWeek(durationMinutes = 60) {
      const ctx = setup([]);
      await settle(ctx.fixture);
      const nextMonday = nextMondayOf(internals(ctx.fixture).visibleDates()[0]);
      const appt = fakeAppointment({
        appointmentDatetime: new Date(`${nextMonday}T10:00:00-04:00`).toISOString(),
        durationMinutes,
      });
      ctx.appointmentsService.getAgenda.mockImplementation(agendaOf([appt]));
      (
        ctx.fixture.nativeElement.querySelector(
          '[aria-label="Semana siguiente"]',
        ) as HTMLButtonElement
      ).click();
      await settle(ctx.fixture);
      return { ...ctx, appt, nextMonday };
    }

    it('al reprogramar, las franjas de la propia cita quedan libres y el click abre el modal de reprogramar', async () => {
      const { fixture, appt, nextMonday } = await withAppointmentNextWeek();
      const at = (m: number) =>
        internals(fixture)
          .cellsFor(nextMonday)
          .find((c) => c.minutes === m)!;
      expect(at(10 * 60 + 30).bookable).toBe(false);

      internals(fixture).onStartReschedule(appt);
      await settle(fixture);

      expect(at(10 * 60 + 30).bookable).toBe(true);
      expect(fixture.nativeElement.querySelector('.agenda__pick')?.textContent).toContain(
        'Juana Perez',
      );
      expect(fixture.nativeElement.querySelector('.agenda-slot--moving')).toBeTruthy();

      const cell = [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          'button.agenda-cell',
        ),
      ].find((b) => b.getAttribute('aria-label')?.includes('a las 10:30'))!;
      cell.click();
      await settle(fixture);

      expect(internals(fixture).bookingSlot()).toEqual({ date: nextMonday, minutes: 10 * 60 + 30 });
      expect(fixture.nativeElement.querySelector('.book-modal__title')?.textContent).toContain(
        'Reprogramar cita',
      );
    });

    it('reprogramar desde la agenda común vuelve a la agenda propia', async () => {
      const { fixture, appt } = await withAppointmentNextWeek();
      [
        ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
          '.agenda__scope-btn',
        ),
      ]
        .find((b) => b.textContent?.includes('Agenda común'))!
        .click();
      await settle(fixture);

      internals(fixture).onStartReschedule(appt);

      expect(internals(fixture).scope()).toBe('mine');
    });

    it('en modo reprogramar los turnos no abren el detalle', async () => {
      const { fixture } = await withAppointmentNextWeek(30);
      internals(fixture).onStartReschedule(fakeAppointment({ id: 'other' }));
      await settle(fixture);

      (fixture.nativeElement.querySelector('.agenda-slot') as HTMLButtonElement).click();
      await settle(fixture);

      expect(internals(fixture).detailAppointment()).toBeNull();
    });

    it('Esc y el botón Cancelar salen del modo reprogramar', async () => {
      const { fixture, appt } = await withAppointmentNextWeek();
      internals(fixture).onStartReschedule(appt);
      internals(fixture).onEscape();
      expect(internals(fixture).rescheduling()).toBeNull();

      internals(fixture).onStartReschedule(appt);
      await settle(fixture);
      (fixture.nativeElement.querySelector('.agenda__pick-cancel') as HTMLButtonElement).click();
      expect(internals(fixture).rescheduling()).toBeNull();
    });

    it('al guardar la reprogramación sale del modo, avisa y recarga', async () => {
      const { fixture, appt, appointmentsService } = await withAppointmentNextWeek();
      internals(fixture).onStartReschedule(appt);
      const loads = agendaLoads(appointmentsService);

      internals(fixture).onBooked(appt);

      expect(internals(fixture).rescheduling()).toBeNull();
      expect(internals(fixture).notice()).toContain('Cita reprogramada: Juana Perez');
      expect(agendaLoads(appointmentsService)).toBe(loads + 1);
    });

    it('al cancelar cierra el detalle, avisa y recarga', async () => {
      const { fixture, appt, appointmentsService } = await withAppointmentNextWeek();
      (fixture.nativeElement.querySelector('.agenda-slot') as HTMLButtonElement).click();
      await settle(fixture);
      const loads = agendaLoads(appointmentsService);

      internals(fixture).onCancelled({ ...appt, status: 'cancelled' });

      expect(internals(fixture).detailAppointment()).toBeNull();
      expect(internals(fixture).notice()).toBe('Cita cancelada: Juana Perez');
      expect(agendaLoads(appointmentsService)).toBe(loads + 1);
    });
  });

  // CLI-208
  it('una cita sin ficha lleva su marca; al unirla a un paciente la pierde y la hoja sigue abierta', async () => {
    const guest = fakeAppointment({ patientId: null, patientFirstName: null, guestFirstName: 'Lucía', source: 'doctor' });
    const { fixture } = setup([guest]);
    await settle(fixture);
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.agenda-slot')!.textContent).toContain('Sin ficha');

    const component = fixture.componentInstance as unknown as {
      onLinked: (a: AppointmentAgendaItem) => void;
      detailAppointment: () => AppointmentAgendaItem | null;
    };
    component.onLinked({ ...guest, patientId: 'p-2', patientFirstName: 'Lucía' });
    fixture.detectChanges();

    expect(root.querySelector('.agenda-slot')!.textContent).not.toContain('Sin ficha');
    expect(component.detailAppointment()?.patientId).toBe('p-2');
  });

  describe('"No asistió"', () => {
    it('pide también las "No asistió" y las dibuja atenuadas con su etiqueta', async () => {
      const noShow = fakeAppointment({ id: 'appt-ns', status: 'no_show' });
      const { fixture, appointmentsService } = setup([]);
      appointmentsService.getAgenda.mockImplementation((filters?: { status?: string }) =>
        of(filters?.status === 'no_show' ? [noShow] : []),
      );
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'no_show' }),
      );
      const slot = fixture.nativeElement.querySelector('.agenda-slot--no-show') as HTMLElement;
      expect(slot.textContent).toContain('No asistió');
      expect(slot.getAttribute('title')).toContain('No asistió');
    });

    it('al marcar o deshacer actualiza el turno en su lugar y avisa, sin recargar', async () => {
      const appt = fakeAppointment();
      const { fixture, appointmentsService } = setup([appt]);
      await settle(fixture);
      const loads = agendaLoads(appointmentsService);
      const component = fixture.componentInstance as unknown as {
        onAttendanceChanged: (a: AppointmentAgendaItem) => void;
        notice: () => string | null;
        detailAppointment: () => AppointmentAgendaItem | null;
      };

      component.onAttendanceChanged({ ...appt, status: 'no_show' });
      await settle(fixture);

      expect(component.detailAppointment()).toBeNull();
      expect(component.notice()).toContain('Marcada como "No asistió"');
      expect(fixture.nativeElement.querySelector('.agenda-slot--no-show')).toBeTruthy();
      expect(agendaLoads(appointmentsService)).toBe(loads);

      component.onAttendanceChanged({ ...appt, status: 'confirmed' });
      expect(component.notice()).toContain('Se deshizo "No asistió"');
    });
  });

  // CLI-152: al terminar de atender, ofrecer agendar la próxima cita.
  describe('próxima cita al terminar la atención', () => {
    type Internals = {
      visibleDates: () => string[];
      selectedDate: () => string;
      bookingSlot: () => { date: string; minutes: number } | null;
      followUpOffer: () => {
        origin: AppointmentAgendaItem;
        upcoming: AppointmentAgendaItem | null;
      } | null;
      followUpPick: () => AppointmentAgendaItem | null;
      onRegisterTreatment: (patientId: string) => void;
      onTreatmentDone: () => void;
      onTreatmentClosed: () => void;
      onAcceptFollowUp: () => void;
      onDismissFollowUp: () => void;
    };
    const internals = (fixture: ComponentFixture<DoctorAgendaComponent>) =>
      fixture.componentInstance as unknown as Internals;

    // Un turno de hace una hora: siempre "de hoy o anterior", sin importar a qué hora corre el test.
    const justAttended = () =>
      fakeAppointment({ appointmentDatetime: new Date(Date.now() - 3_600_000).toISOString() });

    /** Con el detalle de un turno abierto, registra el tratamiento desde ahí. */
    async function registerFrom(origin: AppointmentAgendaItem) {
      const ctx = setup([origin]);
      await settle(ctx.fixture);
      (
        ctx.fixture.componentInstance as unknown as {
          detailAppointment: { set: (a: unknown) => void };
        }
      ).detailAppointment.set(origin);
      internals(ctx.fixture).onRegisterTreatment('patient-1');
      return ctx;
    }
    const registerFromToday = () => registerFrom(justAttended());

    it('al terminar de registrar tratamientos desde un turno de hoy, ofrece agendar la próxima cita', async () => {
      const { fixture } = await registerFromToday();

      internals(fixture).onTreatmentDone();
      await settle(fixture);

      expect(internals(fixture).followUpOffer()?.origin.id).toBe('appt-1');
      expect(fixture.nativeElement.querySelector('.agenda__followup')?.textContent).toContain(
        '¿Agendar la próxima cita de Juana Perez?',
      );
    });

    it('si se cierra el registro sin terminar, no ofrece nada', async () => {
      const { fixture } = await registerFromToday();

      internals(fixture).onTreatmentClosed();
      await settle(fixture);

      expect(internals(fixture).followUpOffer()).toBeNull();
    });

    it('desde un turno futuro no ofrece nada', async () => {
      const { fixture } = await registerFrom(
        fakeAppointment({
          appointmentDatetime: new Date(Date.now() + 3 * 86_400_000).toISOString(),
        }),
      );

      internals(fixture).onTreatmentDone();

      expect(internals(fixture).followUpOffer()).toBeNull();
    });

    it('avisa si el paciente ya tiene una cita futura, sin bloquear', async () => {
      const upcoming = fakeAppointment({
        id: 'appt-next',
        appointmentDatetime: new Date(Date.now() + 5 * 86_400_000).toISOString(),
      });
      const { fixture, appointmentsService } = await registerFromToday();
      appointmentsService.getAgenda.mockImplementation(agendaOf([justAttended(), upcoming]));

      internals(fixture).onTreatmentDone();
      await settle(fixture);

      expect(internals(fixture).followUpOffer()?.upcoming?.id).toBe('appt-next');
      expect(fixture.nativeElement.querySelector('.agenda__followup')?.textContent).toContain(
        'Ya tiene cita el',
      );
    });

    it('"Agendar" lleva a la semana siguiente esperando el click, y el click abre el modal con el paciente fijo', async () => {
      const origin = justAttended();
      const { fixture } = await registerFrom(origin);
      // Lunes de la semana del turno (Bolivia), más 7 días.
      const originDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(
        new Date(origin.appointmentDatetime),
      );
      const weekday = new Date(`${originDay}T12:00:00Z`).getUTCDay();
      const originMonday = Date.parse(`${originDay}T12:00:00Z`) - ((weekday + 6) % 7) * 86_400_000;
      internals(fixture).onTreatmentDone();
      await settle(fixture);

      internals(fixture).onAcceptFollowUp();
      await settle(fixture);

      expect(internals(fixture).followUpOffer()).toBeNull();
      expect(internals(fixture).followUpPick()?.id).toBe('appt-1');
      expect(internals(fixture).selectedDate()).toBe(
        new Date(originMonday + 7 * 86_400_000).toISOString().slice(0, 10),
      );
      expect(fixture.nativeElement.querySelector('.agenda__pick')?.textContent).toContain(
        'Elige el horario de la próxima cita de',
      );

      (fixture.nativeElement.querySelector('button.agenda-cell') as HTMLButtonElement).click();
      await settle(fixture);

      expect(internals(fixture).bookingSlot()).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.book-modal__title')?.textContent).toContain(
        'Agendar próxima cita',
      );
    });

    it('"Ahora no" descarta la oferta', async () => {
      const { fixture } = await registerFromToday();
      internals(fixture).onTreatmentDone();

      internals(fixture).onDismissFollowUp();

      expect(internals(fixture).followUpOffer()).toBeNull();
      expect(internals(fixture).followUpPick()).toBeNull();
    });
  });

  describe('vista de un día en el celular (CLI-248)', () => {
    /** Fecha (YYYY-MM-DD) de hoy en La Paz corrida `days` días. */
    function laPazDate(days = 0): string {
      const laPazNow = new Date(Date.now() - 4 * 60 * 60 * 1000 + days * 24 * 60 * 60 * 1000);
      return laPazNow.toISOString().slice(0, 10);
    }

    /** Lunes de esta semana en La Paz, a las 10:00 de La Paz. */
    function mondayAtLaPazMorning(): { date: string; iso: string } {
      const laPazNow = new Date(Date.now() - 4 * 60 * 60 * 1000);
      const fromMonday = (laPazNow.getUTCDay() + 6) % 7;
      const date = laPazDate(-fromMonday);
      return { date, iso: `${date}T14:00:00.000Z` };
    }

    function el<T extends Element>(
      fixture: ComponentFixture<DoctorAgendaComponent>,
      selector: string,
    ): T | null {
      return (fixture.nativeElement as HTMLElement).querySelector<T>(selector);
    }

    function all(
      fixture: ComponentFixture<DoctorAgendaComponent>,
      selector: string,
    ): HTMLElement[] {
      return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(selector)];
    }

    function navLabel(fixture: ComponentFixture<DoctorAgendaComponent>): string {
      return el(fixture, '.agenda__nav-label')?.textContent?.trim() ?? '';
    }

    async function click(
      fixture: ComponentFixture<DoctorAgendaComponent>,
      target: HTMLElement | null,
    ) {
      target!.click();
      await settle(fixture);
    }

    /** Un día de la tira. */
    function stripDay(fixture: ComponentFixture<DoctorAgendaComponent>, date: string): HTMLElement {
      return el<HTMLElement>(fixture, `[data-date="${date}"]`)!;
    }

    /** La tira se quedó quieta mostrando la semana de `date`. */
    async function scrollStripTo(fixture: ComponentFixture<DoctorAgendaComponent>, date: string) {
      const strip = fixture.debugElement.query(By.directive(AgendaDayStripComponent))
        .componentInstance as AgendaDayStripComponent;
      strip.visibleChange.emit({ first: mondayOf(date), last: addDays(mondayOf(date), 6) });
      await settle(fixture);
    }

    it('muestra solo el día de hoy, con los días en una tira y hoy elegido', async () => {
      const { fixture } = setup([fakeAppointment()], [], [], true);
      await settle(fixture);

      expect(stripDay(fixture, clinicToday()).getAttribute('aria-selected')).toBe('true');
      // Sin encabezados de la semana: una sola columna de día.
      expect(all(fixture, '.agenda-grid__day-header')).toHaveLength(0);
      expect(all(fixture, '.agenda-grid--day .agenda-grid__day-col')).toHaveLength(1);
      expect(all(fixture, '.agenda-slot')).toHaveLength(1);
      expect(navLabel(fixture)).toMatch(/^\p{Lu}\p{Ll}+ \d{1,2} de \p{Ll}+$/u);
      expect(el(fixture, '.agenda__nav-today')).toBeNull();
    });

    it('deslizar de costado sobre las horas no cambia de día', async () => {
      const { fixture } = setup([fakeAppointment()], [], [], true);
      await settle(fixture);
      const before = navLabel(fixture);
      const target = el<HTMLElement>(fixture, '.agenda-slot')!;
      for (const [type, clientX] of [['pointerdown', 300], ['pointermove', 150], ['pointermove', 40], ['pointerup', 40]] as const) {
        target.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, pointerType: 'touch', clientX, clientY: 300 }),
        );
      }
      await settle(fixture);

      expect(navLabel(fixture)).toBe(before);
    });

    describe('la tira de días', () => {
      it('pide los puntos de las semanas que muestra, una sola vez, sin cambiar el día', async () => {
        const { fixture, appointmentsService } = setup([], [], [], true);
        await settle(fixture);
        const day = navLabel(fixture);
        const week = mondayOf(laPazDate(35));
        const appointment = fakeAppointment({ appointmentDatetime: `${addDays(week, 2)}T14:00:00.000Z` });
        appointmentsService.getAgenda.mockClear();
        appointmentsService.getAgenda.mockImplementation(agendaOf([appointment]));

        await scrollStripTo(fixture, week);
        await scrollStripTo(fixture, week);

        expect(agendaLoads(appointmentsService)).toBe(1);
        // Esa semana y una más a cada lado.
        expect(appointmentsService.getAgenda.mock.calls[0][0]).toMatchObject({
          from: addDays(week, -7),
          to: addDays(week, 14),
        });
        expect(stripDay(fixture, addDays(week, 2)).getAttribute('aria-label')).toMatch(/, con citas$/);
        expect(navLabel(fixture)).toBe(day);
        expect(all(fixture, '.agenda-slot')).toHaveLength(0);
      });

      it('si los puntos no cargan, la agenda sigue igual y los vuelve a pedir', async () => {
        const { fixture, appointmentsService } = setup([fakeAppointment()], [], [], true);
        await settle(fixture);
        appointmentsService.getAgenda.mockImplementation(() => throwError(() => new Error('sin red')));
        await scrollStripTo(fixture, laPazDate(35));
        expect(el(fixture, '.agenda__error')).toBeNull();
        expect(all(fixture, '.agenda-slot')).toHaveLength(1);

        appointmentsService.getAgenda.mockClear();
        await scrollStripTo(fixture, laPazDate(35));
        expect(agendaLoads(appointmentsService)).toBe(1);
      });

      it('si una cita cambia, vuelve a pedir los puntos que se ven', async () => {
        const { fixture, appointmentsService } = setup([], [], [], true);
        await settle(fixture);
        await scrollStripTo(fixture, laPazDate(35));
        appointmentsService.getAgenda.mockClear();

        TestBed.inject(ChatActionEvents).notifySettled('appointment_create');
        await settle(fixture);

        const from = appointmentsService.getAgenda.mock.calls.map((c) => (c[0] as unknown as { from: string }).from);
        expect(from).toContain(mondayOf(clinicToday()));
        expect(from).toContain(addDays(mondayOf(laPazDate(35)), -7));
      });

      it('«Hoy» aparece al alejar la tira, y la trae de vuelta', async () => {
        const { fixture } = setup([], [], [], true);
        await settle(fixture);
        const strip = fixture.debugElement.query(By.directive(AgendaDayStripComponent))
          .componentInstance as AgendaDayStripComponent;
        const reveal = vi.spyOn(strip, 'reveal');
        await scrollStripTo(fixture, laPazDate(35));

        await click(fixture, el(fixture, '.agenda__nav-today'));

        expect(reveal).toHaveBeenCalledWith(clinicToday());
      });
    });

    describe('mientras carga otra semana', () => {
      /** Cada pedido queda esperando a que la prueba lo conteste. */
      function setupSlow() {
        const result = setup([], [], [], true);
        const pending = new Map<string, Subject<AppointmentAgendaItem[]>>();
        const slow = (filters?: { status?: string; from?: string }) => {
          if (filters?.status === 'no_show') { return of([]); }
          const answer = new Subject<AppointmentAgendaItem[]>();
          pending.set(filters!.from!, answer);
          return answer;
        };
        const answer = async (week: string, appointments: AppointmentAgendaItem[]) => {
          pending.get(week)!.next(appointments);
          pending.get(week)!.complete();
          await settle(result.fixture);
        };
        return { ...result, slow, answer };
      }

      it('la grilla se queda en su lugar, sin ofrecer horarios hasta tener las citas', async () => {
        const { fixture, appointmentsService, slow, answer } = setupSlow();
        await settle(fixture);
        const grid = el(fixture, '.agenda-grid--day');
        appointmentsService.getAgenda.mockImplementation(slow as never);
        const next = laPazDate(14);

        await click(fixture, stripDay(fixture, next));
        expect(el(fixture, '.agenda-grid--day')).toBe(grid);
        expect(all(fixture, '.agenda-cell')).toHaveLength(0);
        expect(el(fixture, '.agenda-grid__pending')?.textContent).toBe('Cargando agenda...');

        await answer(mondayOf(next), [fakeAppointment({ appointmentDatetime: `${next}T14:00:00.000Z` })]);
        expect(el(fixture, '.agenda-grid__pending')).toBeNull();
        expect(all(fixture, '.agenda-slot')).toHaveLength(1);
        expect(all(fixture, '.agenda-cell').length).toBeGreaterThan(0);
      });

      it('si se elige otra semana antes de que llegue la primera, vale la última', async () => {
        const { fixture, appointmentsService, slow, answer } = setupSlow();
        await settle(fixture);
        appointmentsService.getAgenda.mockImplementation(slow as never);
        const [first, second] = [laPazDate(14), laPazDate(28)];
        await click(fixture, stripDay(fixture, first));
        await click(fixture, stripDay(fixture, second));

        await answer(mondayOf(second), [fakeAppointment({ appointmentDatetime: `${second}T14:00:00.000Z` })]);
        await answer(mondayOf(first), []);

        expect(all(fixture, '.agenda-slot')).toHaveLength(1);
        expect(el(fixture, '.agenda-grid__pending')).toBeNull();
      });

      it('volver a cargar la misma semana no la borra', async () => {
        const { fixture, appointmentsService, slow } = setupSlow();
        await settle(fixture);
        const cells = all(fixture, '.agenda-cell').length;
        expect(cells).toBeGreaterThan(0);
        appointmentsService.getAgenda.mockImplementation(slow as never);

        TestBed.inject(ChatActionEvents).notifySettled('appointment_create');
        await settle(fixture);

        expect(all(fixture, '.agenda-cell')).toHaveLength(cells);
        expect(el(fixture, '.agenda-grid__pending')).toBeNull();
      });
    });

    it('en escritorio sigue la semana completa, sin la tira de días', async () => {
      const { fixture } = setup([fakeAppointment()]);
      await settle(fixture);

      expect(el(fixture, 'app-agenda-day-strip')).toBeNull();
      expect(all(fixture, '.agenda-grid__day-header')).toHaveLength(6);
    });

    it('las flechas pasan de a un día y "Hoy" vuelve al día actual', async () => {
      const { fixture } = setup([fakeAppointment()], [], [], true);
      await settle(fixture);
      const today = navLabel(fixture);

      await click(fixture, all(fixture, '.agenda__nav-btn')[1]);
      expect(navLabel(fixture)).not.toBe(today);
      expect(all(fixture, '.agenda__nav-btn')[1].getAttribute('aria-label')).toBe('Día siguiente');
      // La cita es de hoy: mañana no se ve.
      expect(all(fixture, '.agenda-slot')).toHaveLength(0);

      await click(fixture, el(fixture, '.agenda__nav-today'));
      expect(navLabel(fixture)).toBe(today);
      expect(all(fixture, '.agenda-slot')).toHaveLength(1);

      await click(fixture, all(fixture, '.agenda__nav-btn')[0]);
      await click(fixture, all(fixture, '.agenda__nav-btn')[1]);
      expect(navLabel(fixture)).toBe(today);
    });

    it('al pasar el domingo carga la semana siguiente, y al volver, la anterior', async () => {
      const { fixture, appointmentsService } = setup([], [], [], true);
      await settle(fixture);
      const loadsBefore = agendaLoads(appointmentsService);

      // Desde hoy, a lo sumo 7 pasos llegan al lunes siguiente.
      for (let i = 0; i < 7; i++) {
        await click(fixture, all(fixture, '.agenda__nav-btn')[1]);
      }
      expect(agendaLoads(appointmentsService)).toBe(loadsBefore + 1);

      for (let i = 0; i < 7; i++) {
        await click(fixture, all(fixture, '.agenda__nav-btn')[0]);
      }
      expect(agendaLoads(appointmentsService)).toBe(loadsBefore + 2);
    });

    it('tocar un día de la tira muestra sus citas, y la tira marca los días con citas', async () => {
      const monday = mondayAtLaPazMorning();
      const { fixture } = setup(
        [fakeAppointment({ id: 'lunes', appointmentDatetime: monday.iso })],
        [],
        [],
        true,
      );
      await settle(fixture);

      const mondayChip = stripDay(fixture, monday.date);
      expect(mondayChip.getAttribute('aria-label')).toMatch(/, con citas$/);
      expect(all(fixture, '.strip__dot--on')).toHaveLength(1);

      await click(fixture, mondayChip);

      expect(mondayChip.getAttribute('aria-selected')).toBe('true');
      expect(all(fixture, '.agenda-slot')).toHaveLength(1);
    });

    it('"Reservar horario" propone el día que se está viendo, no el lunes', async () => {
      const laPazNow = new Date(Date.now() - 4 * 60 * 60 * 1000);
      const sunday = laPazDate((7 - laPazNow.getUTCDay()) % 7);
      const { fixture } = setup([], [], [], true);
      await settle(fixture);
      await click(fixture, stripDay(fixture, sunday));

      await click(fixture, el(fixture, '.agenda__block-btn'));

      const dialog = (
        fixture.componentInstance as unknown as { blockDialog: () => { date: string } | null }
      ).blockDialog();
      expect(dialog?.date).toBe(sunday);
    });
  });

  describe('el asistente terminó una acción desde el chat', () => {
    it.each(['appointment_create', 'appointment_cancel', 'time_block_delete'])(
      '%s: la agenda vuelve a cargar sola',
      async (kind) => {
        const { fixture, appointmentsService } = setup();
        await settle(fixture);
        appointmentsService.getAgenda.mockClear();

        TestBed.inject(ChatActionEvents).notifySettled(kind);
        await settle(fixture);

        expect(appointmentsService.getAgenda).toHaveBeenCalled();
      },
    );

    it('lo que no cambia la agenda (un cobro) no la recarga', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      TestBed.inject(ChatActionEvents).notifySettled('qr_charge_create');
      await settle(fixture);

      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('al salir de la agenda deja de escuchar', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      fixture.destroy();
      TestBed.inject(ChatActionEvents).notifySettled('appointment_create');

      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });
  });

  describe('la agenda en la URL (panel del doctor)', () => {
    function withUrl(
      inputs: Record<string, string | boolean>,
      options: { appointments?: AppointmentAgendaItem[]; getById?: Parameters<typeof setup>[4] } = {},
    ) {
      const context = setup(options.appointments ?? [fakeAppointment()], [], [], false, options.getById);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      context.fixture.componentRef.setInput('syncUrl', true);
      for (const [key, value] of Object.entries(inputs)) {
        context.fixture.componentRef.setInput(key, value);
      }
      return { ...context, navigate };
    }
    const lastQuery = (navigate: ReturnType<typeof vi.spyOn>) =>
      (navigate.mock.calls.at(-1) as [unknown, { queryParams: Record<string, unknown> }])[1].queryParams;

    it('?dia= abre la agenda en ese día; uno mal escrito se ignora', async () => {
      const { fixture, appointmentsService } = withUrl({ dia: '2026-03-18' });
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-03-16' }));
      TestBed.resetTestingModule();

      const bad = withUrl({ dia: 'mañana' });
      await settle(bad.fixture);
      expect(bad.appointmentsService.getAgenda).not.toHaveBeenCalledWith(expect.objectContaining({ from: '2026-03-16' }));
    });

    it('si ?dia= cambia con la agenda ya abierta (un botón del asistente), pasa a ese día', async () => {
      const { fixture, appointmentsService } = withUrl({});
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      fixture.componentRef.setInput('dia', '2026-03-18');
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-03-16' }));
    });

    it('?cita= abre esa cita cuando carga la agenda, sin borrarla antes de la dirección; al cerrarla, sale', async () => {
      const { fixture, navigate } = withUrl({ cita: 'appt-1' }, { appointments: [fakeAppointment({ id: 'appt-1' })] });
      const component = fixture.componentInstance as unknown as {
        detailAppointment: { (): AppointmentAgendaItem | null; set: (a: null) => void };
      };
      await settle(fixture);

      expect(component.detailAppointment()?.id).toBe('appt-1');
      expect(navigate).not.toHaveBeenCalled();

      component.detailAppointment.set(null);
      await settle(fixture);
      expect(lastQuery(navigate)).toEqual({ cita: null });
    });

    it('un ?dia= mal escrito, o el del día que ya se ve, no recarga nada', async () => {
      const { fixture, appointmentsService } = withUrl({ dia: '2026-03-18' });
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      fixture.componentRef.setInput('dia', 'mañana');
      await settle(fixture);
      fixture.componentRef.setInput('dia', '2026-03-18');
      await settle(fixture);
      fixture.componentRef.setInput('dia', undefined);
      await settle(fixture);

      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('otro día de la misma semana se muestra sin volver a pedir las citas', async () => {
      const { fixture, appointmentsService } = withUrl({ dia: '2026-03-18' });
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      fixture.componentRef.setInput('dia', '2026-03-20');
      await settle(fixture);

      const focus = (fixture.componentInstance as unknown as { focusDate: () => string }).focusDate();
      expect(focus).toBe('2026-03-20');
      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('donde el día no va en la URL (la agenda del administrador), ?dia= no la mueve', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);
      appointmentsService.getAgenda.mockClear();

      fixture.componentRef.setInput('dia', '2026-03-18');
      await settle(fixture);

      expect(appointmentsService.getAgenda).not.toHaveBeenCalled();
    });

    it('cambiar de semana deja el día en la URL sin sumar historial', async () => {
      const { fixture, navigate } = withUrl({});
      await settle(fixture);

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('[aria-label="Semana siguiente"]')!.click();
      await settle(fixture);

      const [, extras] = navigate.mock.calls.at(-1) as [unknown, { queryParams: { dia: string }; replaceUrl: boolean }];
      expect(extras.queryParams.dia).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(extras.replaceUrl).toBe(true);
    });

    it('abrir una cita la pone en la URL; cerrarla vuelve atrás', async () => {
      const { fixture, navigate } = withUrl({});
      await settle(fixture);
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.agenda-slot')!.click();
      await settle(fixture);
      expect(lastQuery(navigate)).toEqual({ cita: 'appt-1' });

      fixture.componentRef.setInput('cita', 'appt-1');
      await settle(fixture);
      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.detail-modal__close')!.click();
      await settle(fixture);
      expect(back).toHaveBeenCalled();
    });

    it('con ?cita= (un enlace) abre esa cita; si la URL la quita, la hoja se cierra', async () => {
      const { fixture } = withUrl({ cita: 'appt-1' });
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeTruthy();

      fixture.componentRef.setInput('cita', undefined);
      await settle(fixture);
      expect(fixture.nativeElement.querySelector('app-appointment-detail-dialog')).toBeFalsy();
    });

    it('una cita abierta por enlace se cierra limpiando la URL, sin salir de la agenda', async () => {
      const { fixture, navigate } = withUrl({ cita: 'appt-1' });
      await settle(fixture);
      const back = vi.spyOn(TestBed.inject(Location), 'back').mockImplementation(() => undefined);

      (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.detail-modal__close')!.click();
      await settle(fixture);

      expect(back).not.toHaveBeenCalled();
      expect(lastQuery(navigate)).toEqual({ cita: null });
    });

    it('?reprogramar= espera el horario nuevo de esa cita y se limpia de la URL', async () => {
      const { fixture, navigate } = withUrl({ reprogramar: 'appt-1' });
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('.agenda__pick')?.textContent).toContain(
        'Elige el nuevo horario para la cita de',
      );
      expect(lastQuery(navigate)).toEqual({ reprogramar: null });
    });

    it('?agendar= (desde la ficha) espera el horario de la cita de ese paciente', async () => {
      const record = {
        userId: 'user-1',
        displayName: 'Ana',
        email: null,
        phone: null,
        patient: { id: 'patient-9', firstName: 'Ana', lastNamePaternal: 'Pérez', phone: '70000000' },
      } as unknown as PatientWithUser;
      const { fixture, navigate } = withUrl({ agendar: 'patient-9' }, { getById: () => of(record) });
      await settle(fixture);
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('.agenda__pick')?.textContent).toContain(
        'Elige el horario de la próxima cita de',
      );
      expect(fixture.nativeElement.querySelector('.agenda__pick')?.textContent).toContain('Ana Pérez');
      expect(lastQuery(navigate)).toEqual({ agendar: null });
    });

    it('si el paciente de ?agendar= no existe, lo avisa', async () => {
      const { fixture } = withUrl({ agendar: 'x' }, { getById: () => throwError(() => new Error('404')) });
      await settle(fixture);
      await settle(fixture);

      expect(fixture.nativeElement.querySelector('.agenda__notice')?.textContent).toContain('No encontramos a ese paciente');
    });
  });
});
