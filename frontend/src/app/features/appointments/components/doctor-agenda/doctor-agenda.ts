import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  signal,
  computed,
  effect,
  untracked,
  DestroyRef,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  viewChild,
} from '@angular/core';
import { Location, NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { filter, firstValueFrom, forkJoin, map, type Observable } from 'rxjs';
import { AppointmentsService } from '../../services/appointments.service';
import { AuthService } from '../../../../auth/application/auth.service';
import { FALLBACK_DOCTOR_COLOR } from '../../../../shared/constants/doctor-colors';
import { RegisterTreatmentComponent } from '../../../treatments/components/register-treatment/register-treatment';
import type {
  AppointmentAgendaItem,
  DoctorScheduleBlock,
  TimeBlock,
} from '../../models/appointment.model';
import { clinicSlotIso, isWithinSchedule, minutesToHhmm, toMinutes } from '../../models/clinic-schedule.util';
import {
  BookAppointmentDialogComponent,
  type AgendaSlot,
  type BusyInterval,
  type NewPatientSlot,
} from '../book-appointment-dialog/book-appointment-dialog';
import { TimeBlockDialogComponent } from '../time-block-dialog/time-block-dialog';
import { AppointmentDetailDialogComponent } from '../appointment-detail-dialog/appointment-detail-dialog';
import { appointmentPatientLabel } from '../../models/appointment-patient-label';
import { AgendaDayStripComponent, type VisibleDays } from '../agenda-day-strip/agenda-day-strip';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PatientWizardComponent } from '../../../patients/components/patient-wizard/patient-wizard';
import { UNSAVED_CHANGES_MESSAGE, type HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import { addDays, mondayOf } from '../../../../shared/utils/clinic-date.util';
import { ViewportService } from '../../../../shared/services/viewport.service';
import type { PatientPrefill } from '../../../patients/models/patient-prefill';
import { PatientsService } from '../../../patients/services/patients.service';
import type { PatientWithUser } from '../../../patients/models/patient.model';
import {
  ChatActionEvents,
  changesAgenda,
} from '../../../chatbot/services/chat-action-events.service';

const TIME_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  hour: '2-digit',
  minute: '2-digit',
});

const HOUR_MINUTE_FORMATTER = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/La_Paz',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const WEEKDAY_SHORT_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  weekday: 'short',
});

const WEEKDAY_LONG_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  weekday: 'long',
});

const MONTH_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  month: 'long',
});

/** Un día como va en la URL (?dia=). */
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function laPazDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(date);
}

function laPazHourMinute(iso: string): { hour: number; minute: number } {
  const parts = HOUR_MINUTE_FORMATTER.formatToParts(new Date(iso));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '0';
  const hour = Number(get('hour'));
  return { hour: hour === 24 ? 0 : hour, minute: Number(get('minute')) };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1).replace(/\.$/, '');
}

interface WeekendPart {
  readonly date: string;
  readonly weekday: string;
  readonly dayNum: string;
  readonly isToday: boolean;
}

interface DayHeader {
  readonly date: string;
  readonly weekday: string;
  readonly dayNum: string;
  readonly isToday: boolean;
  readonly isWeekend: boolean;
  readonly weekendSecond?: WeekendPart;
}

interface HourMark {
  readonly label: string;
  readonly offset: number;
}

interface GridLine {
  readonly offset: number;
  readonly isHour: boolean;
}

interface SlotLabel {
  readonly offset: number;
  readonly label: string;
  readonly isHour: boolean;
}

export type AgendaScope = 'mine' | 'all';

/** Carril de un turno dentro de su día: turnos que se pisan en el tiempo se reparten el ancho (CLI-110). */
interface SlotLane {
  readonly lane: number;
  readonly lanes: number;
}

/** Franja de 30 min de un día: clickeable para agendar si está libre y es futura (CLI-150). */
interface AgendaCell {
  readonly minutes: number;
  readonly offset: number;
  /** Fuera del horario de atención del doctor: no se pinta, pero igual se puede agendar. */
  readonly offHours: boolean;
  readonly bookable: boolean;
  /** CLI-264: franja de hoy que ya empezó — solo para un paciente que llegó sin cita. */
  readonly walkIn: boolean;
  /** Libre, futura y dentro del horario: se pinta en el naranja suave del libre. */
  readonly open: boolean;
  readonly label: string;
}

/** ?hora=: el formulario de agendar se abre en esa franja apenas carga la agenda. */
interface PendingBooking {
  readonly date: string;
  readonly minutes: number;
}

/** CLI-264: dónde queda la cita del paciente nuevo cuando termine su ficha. */
interface WalkInDraft {
  readonly prefill: PatientPrefill;
  readonly date: string;
  readonly minutes: number;
  readonly durationMinutes: number;
  readonly walkIn: boolean;
}

interface DoctorLegendItem {
  readonly id: string;
  readonly name: string;
  readonly color: string;
}

/**
 * Asigna carriles a los turnos de un mismo día: dos turnos que se solapan en
 * el tiempo nunca comparten carril, y todos los de un mismo grupo de
 * solapamiento usan el mismo ancho (el del grupo más ancho).
 */
function assignLanes(
  starts: readonly { id: string; start: number; duration: number }[],
): Map<string, SlotLane> {
  const sorted = [...starts].sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const result = new Map<string, SlotLane>();
  let group: { id: string; lane: number }[] = [];
  let laneEnds: number[] = [];
  let groupEnd = -Infinity;

  const flush = () => {
    for (const g of group) {
      result.set(g.id, { lane: g.lane, lanes: laneEnds.length });
    }
    group = [];
    laneEnds = [];
  };

  for (const s of sorted) {
    if (s.start >= groupEnd) {
      flush();
    }
    let lane = laneEnds.findIndex((end) => end <= s.start);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = s.start + s.duration;
    groupEnd = Math.max(groupEnd, s.start + s.duration);
    group.push({ id: s.id, lane });
  }
  flush();
  return result;
}

@Component({
  selector: 'app-doctor-agenda',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PageHeaderComponent,
    RegisterTreatmentComponent,
    BookAppointmentDialogComponent,
    TimeBlockDialogComponent,
    AppointmentDetailDialogComponent,
    PatientWizardComponent,
    NgTemplateOutlet,
    AgendaDayStripComponent,
  ],
  templateUrl: './doctor-agenda.html',
  styleUrl: './doctor-agenda.scss',
})
export class DoctorAgendaComponent implements OnInit, HasUnsavedChanges {
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly authService = inject(AuthService);
  private readonly patientsService = inject(PatientsService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  /**
   * En /dashboard/agenda (data.syncUrl de la ruta) el día y la cita abierta
   * van en la URL: recargar deja el mismo día y Atrás cierra la cita. Desde
   * el inicio o la ficha llegan ?reprogramar= (una cita) o ?agendar= (un
   * paciente) para elegir el horario directo. El administrador la usa para
   * que el día quede en la suya.
   */
  readonly syncUrl = input(false);
  readonly dia = input<string | undefined>(undefined);
  readonly cita = input<string | undefined>(undefined);
  readonly reprogramar = input<string | undefined>(undefined);
  readonly agendar = input<string | undefined>(undefined);
  /** ?hora=HH:MM (con ?dia=): desde el Inicio, abre el formulario de agendar en esa franja. */
  readonly hora = input<string | undefined>(undefined);
  private readonly pendingBooking = signal<PendingBooking | null>(null);
  /** La primera carga de citas terminó (bien o mal). */
  private readonly loadedOnce = signal(false);
  /** La hoja de detalle se abrió desde esta pantalla: cerrarla es volver atrás. */
  private detailOpenedHere = false;

  // CLI-64: cuando viene seteado (panel de admin), la agenda mostrada es la
  // de ESE doctor en vez de la del usuario logueado; readOnly apaga cualquier
  // acción de edición (hoy, registrar un tratamiento desde un turno).
  readonly doctorId = input<string | null>(null);
  readonly readOnly = input(false);
  /** CLI-110: fija la agenda común (panel de admin, "Todos los doctores") y oculta el selector. */
  readonly allDoctors = input(false);

  /** "Mi agenda" / "Agenda común" — solo lo elige el doctor en su propia agenda. */
  protected readonly scope = signal<AgendaScope>('mine');
  protected readonly effectiveScope = computed<AgendaScope>(() =>
    this.allDoctors() ? 'all' : this.scope(),
  );
  protected readonly showScopeToggle = computed(() => !this.readOnly() && !this.allDoctors());
  protected readonly title = computed(() => {
    if (this.readOnly()) {
      return 'Agenda';
    }
    return this.effectiveScope() === 'all' ? 'Agenda común' : 'Mi agenda';
  });

  // Grilla horaria de 24 horas, de 00:00 a 24:00, en franjas de 30 min (igual
  // duración que reserva cada cita, ver SLOT_MINUTES en
  // api/src/appointments/domain/ClinicSchedule.ts). Se scrollea hacia arriba y
  // hacia abajo; al abrir arranca en las 09:00 (CLI-192).
  protected readonly GRID_START_HOUR = 0;
  protected readonly GRID_END_HOUR = 24;
  /** Hora a la que queda el scroll al abrir y al cambiar de semana. */
  protected readonly DEFAULT_SCROLL_HOUR = 9;
  protected readonly SLOT_MINUTES = 30;
  protected readonly ROW_HEIGHT_PX = 40;
  protected readonly totalSlots =
    ((this.GRID_END_HOUR - this.GRID_START_HOUR) * 60) / this.SLOT_MINUTES;
  protected readonly gridHeightPx = this.totalSlots * this.ROW_HEIGHT_PX;
  /** Scroll (px) que deja la hora por defecto justo debajo del encabezado fijo. */
  protected readonly defaultScrollPx =
    ((this.DEFAULT_SCROLL_HOUR - this.GRID_START_HOUR) * 60 / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX;

  protected readonly hourMarks: HourMark[] = Array.from(
    { length: this.GRID_END_HOUR - this.GRID_START_HOUR + 1 },
    (_, i) => ({
      label: `${this.GRID_START_HOUR + i}:00`,
      offset: i * (60 / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX,
    }),
  );

  protected readonly gridLines: GridLine[] = Array.from({ length: this.totalSlots }, (_, i) => ({
    offset: i * this.ROW_HEIGHT_PX,
    isHour: i % 2 === 0,
  }));

  // Sábado y domingo comparten una sexta columna (mismo ancho que el resto),
  // dividida horizontalmente por la mitad — cada mitad es un panel con la
  // misma escala 00:00–24:00 que el resto de la semana (para poder registrar
  // una emergencia a cualquier hora), con scroll vertical propio e
  // independiente entre sí. La columna queda fija a la vista (sticky) con el
  // alto del área visible de la grilla, partido entre los dos paneles por CSS
  // (CLI-192): con 24 horas ya no se puede igualar el alto de los demás días.

  protected readonly panelSlotLabels: SlotLabel[] = Array.from(
    { length: this.totalSlots },
    (_, i) => {
      const totalMinutes = i * this.SLOT_MINUTES;
      const hour = this.GRID_START_HOUR + Math.floor(totalMinutes / 60);
      const minute = totalMinutes % 60;
      return {
        offset: i * this.ROW_HEIGHT_PX,
        label: `${hour}:${minute === 0 ? '00' : minute}`,
        isHour: minute === 0,
      };
    },
  );

  protected readonly appointments = signal<AppointmentAgendaItem[]>([]);
  protected readonly loading = signal(false);
  /** La semana (su lunes) de las citas que se están mostrando. */
  private readonly loadedWeek = signal<string | null>(null);
  /** La semana a la vista todavía no llegó: sin sus citas, los horarios parecerían libres. */
  protected readonly weekPending = computed(
    () => this.loading() && this.loadedWeek() !== this.selectedDate(),
  );
  /** Días con citas, para los puntos de la tira. */
  protected readonly busyDates = signal<ReadonlySet<string>>(new Set<string>());
  /** Semanas (sus lunes) cuyos puntos ya se pidieron. */
  private readonly markedWeeks = new Set<string>();
  /** Cambia cuando lo pedido antes ya no vale: otra agenda, o una cita que cambió. */
  private marksVersion = 0;
  private loadVersion = 0;
  private readonly stripVisible = signal<VisibleDays | null>(null);
  private readonly dayStrip = viewChild(AgendaDayStripComponent);
  protected readonly error = signal<string | null>(null);

  protected readonly treatmentPatientId = signal<string | null>(null);

  /**
   * CLI-150: solo en la agenda propia del doctor (ni en la común, ni en la
   * vista de solo lectura del admin) se agenda haciendo click en un horario.
   */
  protected readonly canBook = computed(
    () =>
      this.effectiveScope() === 'mine' &&
      !this.readOnly() &&
      !this.allDoctors() &&
      !this.doctorId(),
  );
  /** Horario de atención del doctor — sombrea lo que queda fuera. */
  protected readonly schedule = signal<DoctorScheduleBlock[]>([]);
  /** CLI-195: horarios que el doctor apartó, de la semana visible. */
  protected readonly timeBlocks = signal<TimeBlock[]>([]);
  /** CLI-195: con valor, el diálogo de reservar horario está abierto (un horario existente o uno nuevo). */
  protected readonly blockDialog = signal<{ block: TimeBlock | null; date: string } | null>(null);
  /** Horario clickeado: con valor, el modal de "Agendar cita" está abierto. */
  protected readonly bookingSlot = signal<AgendaSlot | null>(null);
  /** CLI-264: el horario elegido ya empezó (hoy): el diálogo es para un paciente sin cita. */
  protected readonly bookingWalkIn = signal(false);
  /** CLI-264: paciente nuevo que se está registrando para un horario de la agenda. */
  protected readonly walkInDraft = signal<WalkInDraft | null>(null);
  /** Su ficha ya quedó guardada, aunque falte terminarla. */
  protected readonly walkInSaved = signal(false);
  private readonly walkInWizard = viewChild<PatientWizardComponent>('walkInWizard');
  /** CLI-151: turno propio clickeado — con valor, el detalle está abierto. */
  protected readonly detailAppointment = signal<AppointmentAgendaItem | null>(null);
  /** CLI-151: cita que se está reprogramando — la agenda espera el click en el horario nuevo. */
  protected readonly rescheduling = signal<AppointmentAgendaItem | null>(null);
  /** CLI-152: turno desde el que se registra el tratamiento — al terminar se ofrece agendar la próxima cita. */
  private readonly treatmentOrigin = signal<AppointmentAgendaItem | null>(null);
  /** CLI-152: oferta "¿Agendar la próxima cita?", con la cita futura que el paciente ya tenga, si hay. */
  protected readonly followUpOffer = signal<{
    origin: AppointmentAgendaItem;
    upcoming: AppointmentAgendaItem | null;
  } | null>(null);
  /** CLI-152: próxima cita en curso — la agenda espera el click en el horario, con el paciente fijo. */
  protected readonly followUpPick = signal<AppointmentAgendaItem | null>(null);
  /** Esperando el click en un horario: para reprogramar o para la próxima cita. */
  protected readonly picking = computed(() => this.rescheduling() ?? this.followUpPick());
  /** Confirmación breve después de agendar. */
  protected readonly notice = signal<string | null>(null);
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;

  // Semana completa (lunes a domingo), siempre — nunca arranca en el día
  // actual. Sábado y domingo comparten una sexta columna del mismo ancho
  // que el resto, partida horizontalmente en dos mini-grillas.
  protected readonly VIEW_DAYS = 7;
  protected readonly selectedDate = signal(mondayOf(laPazDateString(new Date())));

  // 104 px de mínimo: desde 1024 px (iPad apaisado, con el sidebar y los
  // márgenes de la página quedan 698 px) entra la semana completa sin
  // deslizar: 56 + 6 × 104 = 680. Antes, 140 px pedían 896 de ancho.
  protected readonly gridTemplateColumns = '56px repeat(6, minmax(104px, 1fr))';

  // CLI-248: en el celular la grilla de 7 columnas no entra (896 px) y las
  // citas de hoy quedaban fuera de la pantalla. Ahí se ve un día a la vez,
  // con la semana en una tira arriba; los datos se siguen cargando por semana.
  // Debajo de 1024 px: en una tablet en vertical, con el sidebar, la semana
  // tampoco entraba (mostraba tres días, CLI-252).
  protected readonly dayView = inject(ViewportService).isCompact;
  protected readonly mobileGridTemplateColumns = '48px 1fr';
  /** Día que muestra la vista de celular; siempre cae dentro de la semana cargada. */
  protected readonly focusDate = signal(laPazDateString(new Date()));

  protected readonly visibleDates = computed(() =>
    Array.from({ length: this.VIEW_DAYS }, (_, i) => addDays(this.selectedDate(), i)),
  );

  protected readonly dayHeaders = computed<DayHeader[]>(() => {
    const today = laPazDateString(new Date());
    const dates = this.visibleDates();
    const headers: DayHeader[] = dates.slice(0, 5).map((date) => ({
      date,
      ...this.dayHeaderParts(date),
      isToday: date === today,
      isWeekend: false,
    }));
    const saturday = dates[5];
    const sunday = dates[6];
    headers.push({
      date: saturday,
      ...this.dayHeaderParts(saturday),
      isToday: saturday === today,
      isWeekend: true,
      weekendSecond: {
        date: sunday,
        ...this.dayHeaderParts(sunday),
        isToday: sunday === today,
      },
    });
    return headers;
  });

  protected readonly isCurrentWeekVisible = computed(
    () => this.selectedDate() === mondayOf(laPazDateString(new Date())),
  );

  protected readonly focusIsToday = computed(
    () => this.focusDate() === laPazDateString(new Date()),
  );

  /** «Hoy» vuelve al día actual, también si solo se alejó la tira. */
  protected readonly showToday = computed(() => {
    if (!this.dayView()) {
      return !this.isCurrentWeekVisible();
    }
    const visible = this.stripVisible();
    const today = laPazDateString(new Date());
    return !this.focusIsToday() || (!!visible && (today < visible.first || today > visible.last));
  });

  /** "Miércoles 7 de octubre": el título de la vista de un día. */
  protected readonly focusLabel = computed(() => {
    const date = this.focusDate();
    const d = new Date(`${date}T12:00:00-04:00`);
    return `${capitalize(WEEKDAY_LONG_FORMATTER.format(d))} ${Number(date.split('-')[2])} de ${MONTH_FORMATTER.format(d)}`;
  });

  protected readonly rangeLabel = computed(() => {
    const dates = this.visibleDates();
    const first = this.dayHeaderParts(dates[0]);
    const lastDate = dates.at(-1)!;
    const last = this.dayHeaderParts(lastDate);
    const month = capitalize(MONTH_FORMATTER.format(new Date(`${lastDate}T12:00:00-04:00`)));
    return `${first.weekday} ${first.dayNum} – ${last.weekday} ${last.dayNum} de ${month}`;
  });

  protected readonly appointmentsByDate = computed(() => {
    const map = new Map<string, AppointmentAgendaItem[]>();
    const minMinutes = this.GRID_START_HOUR * 60;
    const maxMinutes = this.GRID_END_HOUR * 60;
    for (const appt of this.appointments()) {
      const { hour, minute } = laPazHourMinute(appt.appointmentDatetime);
      const minutes = hour * 60 + minute;
      if (minutes < minMinutes || minutes >= maxMinutes) {
        continue;
      }
      const dateKey = laPazDateString(new Date(appt.appointmentDatetime));
      const bucket = map.get(dateKey) ?? [];
      bucket.push(appt);
      map.set(dateKey, bucket);
    }
    return map;
  });

  /** Doctores con turnos en la semana visible — leyenda de la agenda común. */
  protected readonly doctorLegend = computed<DoctorLegendItem[]>(() => {
    const byId = new Map<string, DoctorLegendItem>();
    for (const a of this.appointments()) {
      if (!byId.has(a.doctorId)) {
        byId.set(a.doctorId, {
          id: a.doctorId,
          name: a.doctorName ?? 'Doctor',
          color: a.doctorColor ?? FALLBACK_DOCTOR_COLOR,
        });
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  });

  /** Carril de cada turno dentro de su día (solo hay solapamientos en la agenda común). */
  protected readonly lanesById = computed(() => {
    const lanes = new Map<string, SlotLane>();
    for (const appts of this.appointmentsByDate().values()) {
      const starts = appts.map((a) => {
        const { hour, minute } = laPazHourMinute(a.appointmentDatetime);
        return { id: a.id, start: hour * 60 + minute, duration: this.durationOf(a) };
      });
      for (const [id, lane] of assignLanes(starts)) {
        lanes.set(id, lane);
      }
    }
    return lanes;
  });

  /** CLI-195: los horarios apartados, recortados a cada día visible (minutos desde las 00:00). */
  protected readonly blockSegmentsByDate = computed(() => {
    const result = new Map<string, { block: TimeBlock; start: number; end: number }[]>();
    for (const date of this.visibleDates()) {
      const dayStart = new Date(`${date}T00:00:00-04:00`).getTime();
      const segments: { block: TimeBlock; start: number; end: number }[] = [];
      for (const block of this.timeBlocks()) {
        const start = Math.max(0, (new Date(block.startsAt).getTime() - dayStart) / 60000);
        const end = Math.min(1440, (new Date(block.endsAt).getTime() - dayStart) / 60000);
        if (end > start) {
          segments.push({ block, start, end });
        }
      }
      result.set(date, segments);
    }
    return result;
  });

  /** Franjas de cada día visible, con qué está libre para agendar y qué cae fuera de horario. */
  protected readonly cellsByDate = computed(() => {
    const cells = new Map<string, AgendaCell[]>();
    if (!this.canBook()) {
      return cells;
    }
    const now = Date.now();
    const today = laPazDateString(new Date(now));
    const schedule = this.schedule();
    for (const date of this.visibleDates()) {
      const movingId = this.rescheduling()?.id;
      const busy = this.appointmentsFor(date)
        .filter((a) => a.id !== movingId)
        .map((a) => {
        const { hour, minute } = laPazHourMinute(a.appointmentDatetime);
        const start = hour * 60 + minute;
        return { start, end: start + this.durationOf(a) };
      });
      const blocked = this.blockSegmentsByDate().get(date) ?? [];
      const dayCells: AgendaCell[] = [];
      for (let i = 0; i < this.totalSlots; i++) {
        const minutes = this.GRID_START_HOUR * 60 + i * this.SLOT_MINUTES;
        const occupied =
          busy.some((b) => b.start < minutes + this.SLOT_MINUTES && minutes < b.end) ||
          blocked.some((b) => b.start < minutes + this.SLOT_MINUTES && minutes < b.end);
        const past = new Date(`${date}T${minutesToHhmm(minutes)}:00-04:00`).getTime() <= now;
        // Hoy, lo que ya empezó sirve para el que llegó sin cita (no al reprogramar).
        const walkIn = past && date === today && !occupied && !this.picking();
        const offHours =
          schedule.length > 0 && !isWithinSchedule(schedule, date, minutes, this.SLOT_MINUTES);
        const bookable = (!occupied && !past) || walkIn;
        dayCells.push({
          minutes,
          offset: i * this.ROW_HEIGHT_PX,
          offHours,
          bookable,
          walkIn,
          open: bookable && !walkIn && !offHours,
          label: this.cellLabel(date, minutes, walkIn, offHours),
        });
      }
      cells.set(date, dayCells);
    }
    return cells;
  });

  /**
   * Las demás citas del día del horario elegido, como intervalos en minutos
   * (CLI-194): el modal deja elegir la hora de inicio y la duración, y avisa si
   * pisan alguna. La que se está reprogramando no cuenta.
   */
  protected readonly busyIntervals = computed<BusyInterval[]>(() => {
    const slot = this.bookingSlot();
    if (!slot) {
      return [];
    }
    const movingId = this.rescheduling()?.id;
    const appointments = this.appointmentsFor(slot.date)
      .filter((a) => a.id !== movingId)
      .map((a) => {
        const { hour, minute } = laPazHourMinute(a.appointmentDatetime);
        const start = hour * 60 + minute;
        return { start, end: start + this.durationOf(a) };
      });
    const blocks = (this.blockSegmentsByDate().get(slot.date) ?? []).map((b) => ({
      start: b.start,
      end: b.end,
    }));
    return [...appointments, ...blocks];
  });

  private readonly injector = inject(Injector);
  private readonly gridRef = viewChild<ElementRef<HTMLElement>>('grid');

  private cellLabel(date: string, minutes: number, walkIn: boolean, offHours: boolean): string {
    const time = minutesToHhmm(minutes);
    if (walkIn) {
      return `Paciente sin cita a las ${time}`;
    }
    const label = `Agendar el ${this.dayLabel(date)} a las ${time}`;
    return offHours ? `${label}, fuera de tu horario` : label;
  }

  constructor() {
    // Al abrir la agenda, la vista queda en las 09:00 (la grilla es de 24
    // horas). En escritorio, también al cambiar de semana; en el celular no: al
    // pasar de un día a otro se siguen viendo las mismas horas.
    effect(() => {
      const grid = this.gridRef();
      if (!this.dayView()) {
        this.visibleDates();
      }
      if (!grid) {
        return;
      }
      afterNextRender(() => this.scrollToDefaultHour(grid.nativeElement), {
        injector: this.injector,
      });
    });
    // Reactivo a doctorId (no a selectedDate, que ya dispara su propio
    // reload explícito desde onPrevPage/onNextPage/onToday) — cambia cuando
    // el admin elige otro doctor desde el panel sin desmontar el componente.
    effect(
      () => {
        this.doctorId();
        this.effectiveScope();
        untracked(() => {
          this.loadedWeek.set(null);
          this.busyDates.set(new Set());
          void this.load();
        });
      },
      { allowSignalWrites: true },
    );
    inject(DestroyRef).onDestroy(() => clearTimeout(this.noticeTimer));
    // El asistente agendó, cambió o canceló algo desde el chat (o no pudo,
    // porque lo que se ve acá ya estaba viejo): la agenda se vuelve a cargar.
    inject(ChatActionEvents)
      .settled$.pipe(
        filter(({ kind }) => changesAgenda(kind)),
        takeUntilDestroyed(),
      )
      .subscribe(() => void this.load());
    // ?dia= cambió con la agenda ya abierta (el botón «Ver en la agenda» del
    // asistente): se muestra ese día. Los cambios que hace esta pantalla no
    // entran: `showDay` deja primero el día y recién después la URL.
    effect(() => {
      const day = this.dia();
      untracked(() => {
        if (this.syncUrl() && day && DAY_PATTERN.test(day) && day !== this.focusDate()) {
          this.showDay(day);
        }
      });
    });
    this.syncDetailWithUrl();
    // ?reprogramar=: apenas carga la cita, la agenda espera el horario nuevo.
    effect(() => {
      const id = this.reprogramar();
      const list = this.appointments();
      untracked(() => {
        const found = id ? list.find((a) => a.id === id) : undefined;
        if (found && this.rescheduling()?.id !== id) {
          this.onStartReschedule(found);
          this.clearQueryParam('reprogramar');
        }
      });
    });
    effect(
      () => {
        if (this.canBook()) {
          untracked(() => void this.loadSchedule());
        }
      },
      { allowSignalWrites: true },
    );
    // ?hora=: cuando la agenda cargó, se abre el formulario en esa franja si sigue libre.
    effect(() => {
      const pending = this.pendingBooking();
      if (!pending || !this.loadedOnce()) {
        return;
      }
      const cell = this.cellsFor(pending.date).find((c) => c.minutes === pending.minutes);
      untracked(() => {
        this.pendingBooking.set(null);
        this.clearQueryParam('hora');
        if (cell?.bookable && !cell.walkIn) {
          this.onBookSlot(pending.date, cell);
        } else if (!this.error()) {
          this.showNotice('Ese horario ya no está libre. Elige otro en la agenda.');
        }
      });
    });
  }

  ngOnInit(): void {
    const day = this.dia();
    if (day && DAY_PATTERN.test(day)) {
      this.focusDate.set(day);
      this.selectedDate.set(mondayOf(day));
    }
    const patientId = this.agendar();
    if (patientId && this.canBook()) {
      void this.startBookingFor(patientId);
    }
    const time = this.hora();
    if (time !== undefined) {
      if (/^\d{2}:\d{2}$/.test(time) && this.canBook()) {
        this.pendingBooking.set({ date: this.focusDate(), minutes: toMinutes(time) });
      } else {
        this.clearQueryParam('hora');
      }
    }
  }

  /** ?agendar=: desde la ficha del paciente, la agenda espera el horario de su cita. */
  private async startBookingFor(patientId: string): Promise<void> {
    try {
      const record = await firstValueFrom(this.patientsService.getById(patientId));
      this.scope.set('mine');
      this.followUpPick.set(bookingOriginFor(record));
    } catch {
      this.showNotice('No encontramos a ese paciente. Elige el horario y búscalo al agendar.');
    } finally {
      this.clearQueryParam('agendar');
    }
  }

  /** La cita abierta va en la URL (?cita=): Atrás la cierra y un enlace la abre. */
  private syncDetailWithUrl(): void {
    let wasOpen = false;
    effect(() => {
      const open = this.detailAppointment();
      // Al entrar por un enlace la cita todavía no cargó: eso no es haberla cerrado.
      const closed = !open && wasOpen;
      wasOpen = !!open;
      untracked(() => {
        if (!this.syncUrl()) {
          return;
        }
        const inUrl = this.cita();
        if (open && inUrl !== open.id) {
          this.detailOpenedHere = true;
          void this.router.navigate([], { queryParams: { cita: open.id }, queryParamsHandling: 'merge' });
        } else if (closed && inUrl) {
          if (this.detailOpenedHere) {
            this.detailOpenedHere = false;
            this.location.back();
          } else {
            this.clearQueryParam('cita');
          }
        }
      });
    });
    effect(() => {
      const id = this.cita();
      const list = this.appointments();
      untracked(() => {
        if (!this.syncUrl()) {
          return;
        }
        const open = this.detailAppointment();
        if (!id && open) {
          this.detailOpenedHere = false;
          this.detailAppointment.set(null);
        } else if (id && !open) {
          const found = list.find((a) => a.id === id);
          if (found) {
            this.detailAppointment.set(found);
          }
        }
      });
    });
  }

  private clearQueryParam(name: string): void {
    if (this.syncUrl()) {
      void this.router.navigate([], {
        queryParams: { [name]: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
  }

  /** Pone el scroll de la grilla (y el de cada panel de fin de semana) en la hora por defecto. */
  private scrollToDefaultHour(grid: HTMLElement): void {
    grid.scrollTop = this.defaultScrollPx;
    grid.querySelectorAll<HTMLElement>('.agenda-mini-panel').forEach((panel) => {
      panel.scrollTop = this.defaultScrollPx;
    });
  }

  /** Sin horario cargado solo no se sombrea nada — agendar sigue funcionando. */
  private async loadSchedule(): Promise<void> {
    if (this.schedule().length > 0) {
      return;
    }
    try {
      this.schedule.set(await firstValueFrom(this.appointmentsService.getMySchedule()));
    } catch {
      this.schedule.set([]);
    }
  }

  private dayLabel(date: string): string {
    const { weekday, dayNum } = this.dayHeaderParts(date);
    return `${weekday.toLowerCase()} ${dayNum}`;
  }

  /** Duración real del turno — una cita vieja sin el dato ocupa una franja. */
  protected durationOf(a: AppointmentAgendaItem): number {
    return a.durationMinutes > 0 ? a.durationMinutes : this.SLOT_MINUTES;
  }

  protected apptHeightPx(a: AppointmentAgendaItem): number {
    return (this.durationOf(a) / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX;
  }

  protected cellsFor(date: string): AgendaCell[] {
    return this.cellsByDate().get(date) ?? [];
  }

  protected onBookSlot(date: string, cell: AgendaCell): void {
    if (!this.canBook() || !cell.bookable) {
      return;
    }
    this.bookingSlot.set({ date, minutes: cell.minutes });
    this.bookingWalkIn.set(cell.walkIn);
  }

  protected onBookingClosed(): void {
    this.bookingSlot.set(null);
  }

  /** CLI-264: del diálogo a la ficha del paciente nuevo; la cita se crea al terminarla. */
  protected onNewPatient(choice: NewPatientSlot): void {
    const slot = this.bookingSlot();
    if (!slot) {
      return;
    }
    this.walkInSaved.set(false);
    this.walkInDraft.set({ date: slot.date, ...choice, walkIn: this.bookingWalkIn() });
    this.bookingSlot.set(null);
  }

  /** Solo hay algo sin guardar mientras se registra al paciente nuevo encima de la agenda. */
  hasUnsavedChanges(): boolean {
    return this.walkInWizard()?.hasUnsavedChanges() ?? false;
  }

  unsavedChangesMessage(): string {
    return this.walkInWizard()?.unsavedChangesMessage() ?? UNSAVED_CHANGES_MESSAGE;
  }

  protected onWalkInCancelled(): void {
    if (this.hasUnsavedChanges() && !globalThis.confirm(this.unsavedChangesMessage())) {
      return;
    }
    this.walkInDraft.set(null);
    if (this.walkInSaved()) {
      this.showNotice('La ficha quedó registrada, pero la cita no. Toca el horario en la agenda para agendarla.');
    }
  }

  /** Ficha terminada: queda su cita en el horario elegido y se abre para registrar el tratamiento. */
  protected async onWalkInRegistered(patientId: string | null): Promise<void> {
    const draft = this.walkInDraft();
    this.walkInDraft.set(null);
    if (!draft || !patientId) {
      return;
    }
    try {
      const created = await firstValueFrom(
        this.appointmentsService.createByDoctor({
          patientId,
          appointmentDatetime: clinicSlotIso(draft.date, draft.minutes),
          durationMinutes: draft.durationMinutes,
          ...(draft.walkIn && { walkIn: true }),
        }),
      );
      this.showNotice(`Cita registrada: ${this.patientLabel(created)} · ${this.formatDatetime(created.appointmentDatetime)}`);
      await this.load();
      this.detailAppointment.set(created);
    } catch {
      this.showNotice('La ficha quedó registrada, pero no se pudo crear la cita. Tócala en la agenda para agendarla.');
    }
  }

  protected onBooked(saved: AppointmentAgendaItem): void {
    const verb = this.rescheduling() ? 'reprogramada' : 'agendada';
    this.bookingSlot.set(null);
    this.onStopPicking();
    this.showNotice(
      `Cita ${verb}: ${this.patientLabel(saved)} · ${this.dayLabelOf(saved.appointmentDatetime)} ${this.formatDatetime(saved.appointmentDatetime)}`,
    );
    void this.load();
  }

  private dayLabelOf(iso: string): string {
    return this.dayLabel(laPazDateString(new Date(iso)));
  }

  protected onDetailClosed(): void {
    this.detailAppointment.set(null);
  }

  protected onRegisterTreatment(patientId: string): void {
    this.treatmentOrigin.set(this.detailAppointment());
    this.detailAppointment.set(null);
    this.treatmentPatientId.set(patientId);
  }

  /** "Reprogramar": la agenda propia pasa a esperar el click en el horario nuevo. */
  protected onStartReschedule(appointment: AppointmentAgendaItem): void {
    this.detailAppointment.set(null);
    this.scope.set('mine');
    this.rescheduling.set(appointment);
  }

  protected onStopPicking(): void {
    this.rescheduling.set(null);
    this.followUpPick.set(null);
  }

  /** CLI-208: marcar o deshacer "No asistió" — el turno se actualiza en su lugar, sin recargar. */
  protected onAttendanceChanged(updated: AppointmentAgendaItem): void {
    this.detailAppointment.set(null);
    this.appointments.update((list) => list.map((a) => (a.id === updated.id ? updated : a)));
    this.showNotice(
      updated.status === 'no_show'
        ? `Marcada como "No asistió": ${this.patientLabel(updated)}`
        : `Se deshizo "No asistió": ${this.patientLabel(updated)}`,
    );
  }

  /** La cita ya tiene ficha: la hoja sigue abierta, con lo que ahora se puede hacer. */
  protected onLinked(updated: AppointmentAgendaItem): void {
    this.appointments.update((list) => list.map((a) => (a.id === updated.id ? updated : a)));
    this.detailAppointment.set(updated);
  }

  protected onCancelled(cancelled: AppointmentAgendaItem): void {
    this.detailAppointment.set(null);
    this.showNotice(`Cita cancelada: ${this.patientLabel(cancelled)}`);
    void this.load();
  }

  /** Esc sale del modo "elegí el nuevo horario" (con un modal abierto, Esc cierra el modal). */
  @HostListener('document:keydown.escape')
  protected onEscape(): void {
    if (this.picking() && !this.bookingSlot() && !this.detailAppointment()) {
      this.onStopPicking();
    }
  }

  private showNotice(text: string): void {
    this.notice.set(text);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => this.notice.set(null), 5000);
  }

  private dayHeaderParts(dateStr: string): { weekday: string; dayNum: string } {
    const d = new Date(`${dateStr}T12:00:00-04:00`);
    return {
      weekday: capitalize(WEEKDAY_SHORT_FORMATTER.format(d)),
      dayNum: String(Number(dateStr.split('-')[2])),
    };
  }

  /** Trae la semana a la vista. `navigating`: solo cambió la semana, los puntos de la tira siguen valiendo. */
  private async load({ navigating = false } = {}): Promise<void> {
    const version = ++this.loadVersion;
    const from = this.selectedDate();
    const to = addDays(from, this.VIEW_DAYS);
    if (!navigating) {
      this.marksVersion++;
      this.markedWeeks.clear();
    }
    this.markedWeeks.add(from);
    this.loading.set(true);
    this.error.set(null);
    // Aparte de las citas: no demora ni rompe la carga de la agenda.
    void this.loadTimeBlocks(from, to, version);
    const visible = this.stripVisible();
    if (this.dayView() && visible) {
      void this.loadMarks(visible);
    }
    try {
      const result = await firstValueFrom(this.agendaBetween(from, to));
      if (version !== this.loadVersion) {
        return; // Ya se está mirando otra semana.
      }
      this.appointments.set(result);
      this.loadedWeek.set(from);
      this.markBusy(from, to, result);
    } catch {
      this.markedWeeks.delete(from);
      if (version === this.loadVersion) {
        this.error.set('No pudimos cargar la agenda.');
      }
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false);
        this.loadedOnce.set(true);
      }
    }
  }

  /** Las citas entre dos días (`to` no entra), de la agenda que se está mirando. */
  private agendaBetween(from: string, to: string): Observable<AppointmentAgendaItem[]> {
    const filters = {
      from,
      to,
      doctorId: this.doctorId() ?? undefined,
      scope: this.effectiveScope() === 'all' ? ('all' as const) : undefined,
    };
    // CLI-208: las "No asistió" siguen en la agenda (atenuadas) para poder deshacerlo.
    return forkJoin([
      this.appointmentsService.getAgenda({ ...filters, status: 'confirmed' }),
      this.appointmentsService.getAgenda({ ...filters, status: 'no_show' }),
    ]).pipe(
      map(([confirmed, noShow]) =>
        [...confirmed, ...noShow].sort((a, b) =>
          a.appointmentDatetime.localeCompare(b.appointmentDatetime),
        ),
      ),
    );
  }

  /** La tira se quedó quieta en otros días. */
  protected onStripVisible(visible: VisibleDays): void {
    this.stripVisible.set(visible);
    void this.loadMarks(visible);
  }

  /** Los puntos de las semanas que muestra la tira, y de una más a cada lado. */
  private async loadMarks({ first, last }: VisibleDays): Promise<void> {
    const weeks: string[] = [];
    for (let week = addDays(mondayOf(first), -7); week <= addDays(last, 7); week = addDays(week, 7)) {
      if (!this.markedWeeks.has(week)) {
        weeks.push(week);
      }
    }
    if (weeks.length === 0) {
      return;
    }
    weeks.forEach((week) => this.markedWeeks.add(week));
    const version = this.marksVersion;
    const from = weeks[0];
    const to = addDays(weeks.at(-1)!, 7);
    try {
      const result = await firstValueFrom(this.agendaBetween(from, to));
      if (version === this.marksVersion) {
        this.markBusy(from, to, result);
      }
    } catch {
      // Es solo un aviso: se vuelve a pedir la próxima vez que se vean esos días.
      if (version === this.marksVersion) {
        weeks.forEach((week) => this.markedWeeks.delete(week));
      }
    }
  }

  private markBusy(from: string, to: string, appointments: readonly AppointmentAgendaItem[]): void {
    this.busyDates.update((dates) => {
      const outside = [...dates].filter((date) => date < from || date >= to);
      const inside = appointments.map((a) => laPazDateString(new Date(a.appointmentDatetime)));
      return new Set([...outside, ...inside]);
    });
  }

  /** CLI-195: solo en la agenda propia; si falla, la agenda se ve igual (el backend igual los respeta). */
  private async loadTimeBlocks(from: string, to: string, version: number): Promise<void> {
    let blocks: TimeBlock[] = [];
    if (this.canBook()) {
      try {
        blocks = await firstValueFrom(this.appointmentsService.getTimeBlocks(from, to));
      } catch {
        // Sin ellos la agenda se ve igual.
      }
    }
    if (version === this.loadVersion) {
      this.timeBlocks.set(blocks);
    }
  }

  protected blockTopPx(start: number): number {
    return ((start - this.GRID_START_HOUR * 60) / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX;
  }

  protected blockHeightPx(start: number, end: number): number {
    return ((end - start) / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX;
  }

  protected blocksFor(date: string) {
    return this.blockSegmentsByDate().get(date) ?? [];
  }

  protected onNewBlock(): void {
    // En el celular se propone el día que se está viendo, no el lunes.
    const date = this.dayView() ? this.focusDate() : this.selectedDate();
    this.blockDialog.set({ block: null, date });
  }

  protected onOpenBlock(block: TimeBlock, date: string): void {
    this.blockDialog.set({ block, date });
  }

  protected onBlockClosed(): void {
    this.blockDialog.set(null);
  }

  protected onBlockSaved(): void {
    this.blockDialog.set(null);
    this.showNotice('Horario reservado.');
    void this.load();
  }

  protected onBlockRemoved(): void {
    this.blockDialog.set(null);
    this.showNotice('Reserva quitada.');
    void this.load();
  }

  protected appointmentsFor(date: string): AppointmentAgendaItem[] {
    return this.appointmentsByDate().get(date) ?? [];
  }

  protected apptTopPx(appt: AppointmentAgendaItem): number {
    const { hour, minute } = laPazHourMinute(appt.appointmentDatetime);
    const minutesFromStart = hour * 60 + minute - this.GRID_START_HOUR * 60;
    return (minutesFromStart / this.SLOT_MINUTES) * this.ROW_HEIGHT_PX;
  }

  protected setScope(scope: AgendaScope): void {
    this.scope.set(scope);
  }

  protected slotColor(a: AppointmentAgendaItem): string {
    return a.doctorColor ?? FALLBACK_DOCTOR_COLOR;
  }

  /** Posición horizontal del turno dentro de la columna del día, según su carril. */
  protected slotLeft(a: AppointmentAgendaItem): string {
    const { lane, lanes } = this.lanesById().get(a.id) ?? { lane: 0, lanes: 1 };
    return `calc(4px + (100% - 8px) * ${lane} / ${lanes})`;
  }

  protected slotWidth(a: AppointmentAgendaItem): string {
    const { lanes } = this.lanesById().get(a.id) ?? { lanes: 1 };
    return `calc((100% - 8px) / ${lanes} - ${lanes > 1 ? 2 : 0}px)`;
  }

  /** Solo se abre el detalle de un turno propio — en la agenda común, los ajenos son de consulta. */
  protected canOpen(a: AppointmentAgendaItem): boolean {
    if (this.readOnly() || this.picking()) {
      return false;
    }
    return this.effectiveScope() !== 'all' || a.doctorId === this.authService.currentUser()?.id;
  }

  protected slotTitle(a: AppointmentAgendaItem): string {
    const parts = [
      this.formatDatetime(a.appointmentDatetime),
      this.patientLabel(a),
      this.patientPhone(a),
    ];
    if (a.treatmentName) {
      parts.push(a.treatmentName);
    }
    if (a.source === 'doctor') {
      parts.push('Agendada por el doctor');
    }
    if (a.status === 'no_show') {
      parts.push('No asistió');
    }
    if (this.effectiveScope() === 'all') {
      parts.unshift(a.doctorName ?? 'Doctor');
    }
    return parts.join(' · ');
  }

  protected patientLabel(a: AppointmentAgendaItem): string {
    return appointmentPatientLabel(a);
  }

  protected patientPhone(a: AppointmentAgendaItem): string {
    return a.patientPhone ?? a.guestPhone ?? '—';
  }

  protected formatDatetime(iso: string): string {
    return TIME_FORMATTER.format(new Date(iso));
  }

  protected onPrevPage(): void {
    if (this.dayView()) {
      this.showDay(addDays(this.focusDate(), -1));
      return;
    }
    this.showWeek(addDays(this.selectedDate(), -7));
  }

  protected onNextPage(): void {
    if (this.dayView()) {
      this.showDay(addDays(this.focusDate(), 1));
      return;
    }
    this.showWeek(addDays(this.selectedDate(), 7));
  }

  protected onToday(): void {
    const today = laPazDateString(new Date());
    if (this.focusDate() === today) {
      // Ya es el día a la vista: solo se había alejado la tira.
      this.dayStrip()?.reveal(today);
    }
    this.showDay(today);
  }

  /** Vista de celular: elegir un día de la tira. */
  protected onSelectDay(date: string): void {
    this.showDay(date);
  }

  /** Muestra ese día y, si cae en otra semana, carga esa semana. */
  private showDay(date: string): void {
    this.focusDate.set(date);
    this.rememberDay(date);
    const monday = mondayOf(date);
    if (monday !== this.selectedDate()) {
      this.selectedDate.set(monday);
      void this.load({ navigating: true });
    }
  }

  /** El día a la vista queda en la URL (sin sumar entradas al historial). */
  private rememberDay(date: string): void {
    if (!this.syncUrl()) {
      return;
    }
    const today = laPazDateString(new Date());
    void this.router.navigate([], {
      queryParams: { dia: date === today ? null : date },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  /** Cambio de semana del escritorio: el día de celular queda en hoy o en el lunes. */
  private showWeek(monday: string): void {
    const today = laPazDateString(new Date());
    const day = mondayOf(today) === monday ? today : monday;
    this.focusDate.set(day);
    this.rememberDay(day);
    this.selectedDate.set(monday);
    void this.load({ navigating: true });
  }

  protected onOpenDetail(a: AppointmentAgendaItem): void {
    if (!this.canOpen(a)) {
      return;
    }
    this.detailAppointment.set(a);
  }

  protected onTreatmentClosed(): void {
    this.treatmentPatientId.set(null);
    this.treatmentOrigin.set(null);
    void this.load();
  }

  /**
   * CLI-152: terminó de registrar tratamientos desde un turno de hoy o anterior —
   * con el paciente todavía en el consultorio, se ofrece agendar el control.
   */
  protected onTreatmentDone(): void {
    const origin = this.treatmentOrigin();
    this.onTreatmentClosed();
    const today = laPazDateString(new Date());
    if (!origin?.patientId || laPazDateString(new Date(origin.appointmentDatetime)) > today) {
      return;
    }
    this.followUpOffer.set({ origin, upcoming: null });
    void this.loadUpcomingFor(origin, today);
  }

  /** La próxima cita que el paciente ya tiene con este doctor, para avisarla en la oferta (no bloquea). */
  private async loadUpcomingFor(origin: AppointmentAgendaItem, today: string): Promise<void> {
    try {
      const upcoming = await firstValueFrom(
        this.appointmentsService.getAgenda({
          status: 'confirmed',
          from: today,
          to: addDays(today, 365),
        }),
      );
      const now = Date.now();
      const next =
        upcoming.find(
          (a) =>
            a.patientId === origin.patientId &&
            a.id !== origin.id &&
            new Date(a.appointmentDatetime).getTime() > now,
        ) ?? null;
      if (next && this.followUpOffer()?.origin.id === origin.id) {
        this.followUpOffer.set({ origin, upcoming: next });
      }
    } catch {
      // Sin el dato, la oferta sigue igual — es solo un aviso.
    }
  }

  protected upcomingLabel(a: AppointmentAgendaItem): string {
    return `${this.dayLabelOf(a.appointmentDatetime)} a las ${this.formatDatetime(a.appointmentDatetime)}`;
  }

  /** "Agendar": la semana siguiente a la del turno, esperando el click en el horario. */
  protected onAcceptFollowUp(): void {
    const offer = this.followUpOffer();
    if (!offer) {
      return;
    }
    this.followUpOffer.set(null);
    this.scope.set('mine');
    this.followUpPick.set(offer.origin);
    // El mismo día de la semana siguiente. Antes solo cambiaba la semana y, en
    // el celular, el día a la vista quedaba fuera de ella: sin franjas para tocar.
    this.showDay(addDays(laPazDateString(new Date(offer.origin.appointmentDatetime)), 7));
  }

  protected onDismissFollowUp(): void {
    this.followUpOffer.set(null);
  }
}

/**
 * Agendar desde la ficha: la agenda usa el mismo modo que "Agendar la próxima
 * cita" (paciente fijo, se elige el horario), con una cita de origen armada
 * con los datos de la ficha.
 */
function bookingOriginFor(record: PatientWithUser): AppointmentAgendaItem {
  const p = record.patient;
  return {
    id: `ficha-${p?.id ?? record.userId}`,
    appointmentDatetime: new Date().toISOString(),
    status: 'confirmed',
    patientId: p?.id ?? null,
    patientFirstName: p?.firstName ?? record.displayName,
    patientLastNamePaternal: p?.lastNamePaternal ?? null,
    patientPhone: p?.phone ?? record.phone,
    patientEmail: record.email,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: '',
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
