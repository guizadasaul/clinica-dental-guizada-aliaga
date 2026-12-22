import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { Signal, WritableSignal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DOCUMENT, Location, NgTemplateOutlet } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { forkJoin, map } from 'rxjs';
import type { Observable, Subscription } from 'rxjs';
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
import { weekdayOf } from '../../../appointments/models/clinic-schedule.util';
import { AppointmentDetailDialogComponent } from '../../../appointments/components/appointment-detail-dialog/appointment-detail-dialog';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';
import { WEEKDAY_LABELS } from '../../../../shared/utils/schedule-blocks.util';
import { ToastService } from '../../../../shared/services/toast.service';
import { ViewportService } from '../../../../shared/services/viewport.service';
import { doctorGreetingName } from '../../doctor-greeting.util';
import {
  addClinicDays,
  bandMaxPerRow,
  buildDayBand,
  clinicMinuteOf,
  clinicTime,
  dayAppointments,
  patientFacts,
  toBandAppointment,
} from '../../utils/day-band';
import type { DayBand, DayBandAppointment } from '../../utils/day-band';
import {
  RESOLVE_EMPTY_TEXT,
  buildDayHeadline,
  buildNextDayLine,
  buildReceivable,
  buildResolveList,
  buildWeek,
  defaultSelectedId,
} from '../../utils/day-summary';
import type { DayPatientsInput, DaySummaryInput } from '../../utils/day-summary';
import { DayBandComponent } from '../day-band/day-band';
import { DayPatientPanelComponent } from '../day-patient-panel/day-patient-panel';
import type { PanelLoadState } from '../day-patient-panel/day-patient-panel';
import { WeekBarsComponent } from '../week-bars/week-bars';

/** Días que trae la agenda del Inicio, hoy incluido. */
const WEEK_DAYS = 7;
/** Cada cuánto se mueven la marca de la hora y los estados por reloj. */
const CLOCK_TICK_MS = 60_000;
/** Al volver a la pestaña con datos más viejos que esto, se piden otra vez. */
const RELOAD_AFTER_MS = 5 * 60_000;
/** Tope de fichas por pedido de GET /patients/briefs: con más, se piden en lotes. */
const MAX_BRIEF_IDS = 50;
const NOON_MINUTE = 12 * 60;
const EVENING_MINUTE = 19 * 60;

const MONTHS = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

/** El día, su horario, la agenda y la hora, más los saldos y las fichas de los pacientes. */
type DayInput = DaySummaryInput & DayPatientsInput;

/** Lo que se pide aparte: cada pedido carga, falla y se reintenta por su lado. */
type SlotKey = 'agenda' | 'schedule' | 'timeBlocks' | 'balances' | 'briefs';

interface Slot<T> {
  /** Lo último que cargó bien; null si nunca cargó. Un fallo posterior no lo borra. */
  readonly value: T | null;
  /** El último pedido falló. */
  readonly failed: boolean;
  /** Hay un pedido en curso. */
  readonly busy: boolean;
}

function emptySlot<T>(): Slot<T> {
  return { value: null, failed: false, busy: false };
}

/** Ya respondió, bien o mal: deja de mostrarse su esqueleto. */
function settled(slot: Slot<unknown>): boolean {
  return slot.value !== null || slot.failed;
}

/** Falló y no hay nada anterior que mostrar. */
function failedEmpty(slot: Slot<unknown>): boolean {
  return slot.value === null && slot.failed;
}

function loadState(slot: Slot<unknown>): PanelLoadState {
  if (slot.value !== null) {
    return 'ready';
  }
  return slot.failed ? 'error' : 'loading';
}

/** "miércoles 23 de diciembre". */
function longDate(date: string): string {
  const weekday = WEEKDAY_LABELS[weekdayOf(date)].toLowerCase();
  const month = MONTHS[Number(date.slice(5, 7)) - 1];
  return `${weekday} ${Number(date.slice(8, 10))} de ${month}`;
}

function greetingAt(minute: number): string {
  if (minute < NOON_MINUTE) {
    return 'Buenos días';
  }
  return minute < EVENING_MINUTE ? 'Buenas tardes' : 'Buenas noches';
}

/** Las fichas distintas de las citas de hoy (los invitados no tienen). */
function todayPatientIds(
  items: readonly AppointmentAgendaItem[],
  date: string,
  now: number,
): string[] {
  const ids = new Set<string>();
  for (const appointment of dayAppointments(items, date, now)) {
    if (appointment.item.patientId !== null) {
      ids.add(appointment.item.patientId);
    }
  }
  return [...ids];
}

/** Los ids en lotes de MAX_BRIEF_IDS, el tope que acepta la API por pedido. */
function inBatches(ids: readonly string[]): string[][] {
  const batches: string[][] = [];
  for (let start = 0; start < ids.length; start += MAX_BRIEF_IDS) {
    batches.push(ids.slice(start, start + MAX_BRIEF_IDS));
  }
  return batches;
}

/** La cita tal como la dibuja la franja (con su marca "Fuera de tu horario" si la lleva). */
function findInBand(band: DayBand | null, id: string): DayBandAppointment | null {
  for (const row of band?.rows ?? []) {
    const cells = row.kind === 'off' ? [row] : row.cells;
    for (const cell of cells) {
      const found =
        cell.kind === 'free' || cell.kind === 'blocked'
          ? undefined
          : cell.appointments.find((a) => a.id === id);
      if (found) {
        return found;
      }
    }
  }
  return null;
}

/** Un aviso de la pantalla con su "Reintentar". */
interface Notice {
  readonly key: SlotKey;
  readonly text: string;
  readonly busy: boolean;
}

/**
 * Inicio del doctor: la jornada de hoy dibujada como una franja horaria; se
 * toca una cita y al lado aparece ese paciente. Aquí se cargan los datos, corre
 * el reloj y se decide qué bloque queda elegido; las reglas viven en
 * `utils/day-band` y `utils/day-summary`, y el dibujo en los tres componentes
 * de presentación. Se abre muchas veces al día: nada entra animado.
 */
@Component({
  selector: 'app-doctor-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterLink,
    AppointmentDetailDialogComponent,
    DayBandComponent,
    DayPatientPanelComponent,
    WeekBarsComponent,
  ],
  templateUrl: './doctor-dashboard.html',
  styleUrl: './doctor-dashboard.scss',
})
export class DoctorDashboardComponent implements OnInit {
  private readonly authService = inject(AuthService);
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly patientsService = inject(PatientsService);
  private readonly financesService = inject(FinancesService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private readonly toasts = inject(ToastService);
  private readonly viewport = inject(ViewportService);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly injector = inject(Injector);

  /** ?cita= de la URL: la cita abierta en la hoja de detalle (Atrás la cierra). */
  readonly cita = input<string | undefined>(undefined);
  /** ?ver= de la URL: el bloque que eligió el doctor (recargar conserva al paciente). */
  readonly ver = input<string | undefined>(undefined);

  // ─── Reloj ─────────────────────────────────────────────────────────────────

  /** Mueve la marca de la hora y los estados sin volver a pedir la agenda. */
  private readonly now = signal(Date.now());
  /** El día que se está mostrando, "YYYY-MM-DD" en Bolivia. */
  private readonly date = signal(clinicToday());
  private clock: ReturnType<typeof setTimeout> | undefined;
  /** Cuándo se pidieron los datos por última vez. */
  private loadedAt = 0;

  // ─── Datos ─────────────────────────────────────────────────────────────────

  /** La agenda de 7 días tal como viene (cualquier estado). */
  protected readonly agenda = signal<Slot<AppointmentAgendaItem[]>>(emptySlot());
  private readonly schedule = signal<Slot<DoctorScheduleBlock[]>>(emptySlot());
  private readonly timeBlocks = signal<Slot<TimeBlock[]>>(emptySlot());
  private readonly balances = signal<Slot<PatientBalance[]>>(emptySlot());
  private readonly briefs = signal<Slot<PatientBrief[]>>(emptySlot());
  /** Cuándo cargó bien la agenda por última vez. */
  private readonly agendaLoadedAt = signal(0);

  private readonly slots: Readonly<Record<SlotKey, Signal<Slot<unknown>>>> = {
    agenda: this.agenda,
    schedule: this.schedule,
    timeBlocks: this.timeBlocks,
    balances: this.balances,
    briefs: this.briefs,
  };
  private readonly loaders: Readonly<Record<SlotKey, () => void>> = {
    agenda: () => this.loadAgenda(),
    schedule: () => this.loadSchedule(),
    timeBlocks: () => this.loadTimeBlocks(),
    balances: () => this.loadBalances(),
    briefs: () => this.loadBriefs(),
  };
  /** El pedido en curso de cada uno: uno nuevo descarta la respuesta del anterior. */
  private readonly requests: Partial<Record<SlotKey, Subscription>> = {};
  /** Lo que el doctor pidió con "Reintentar" y todavía no respondió. */
  private readonly retried = new Set<SlotKey>();
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  // ─── Saludo ────────────────────────────────────────────────────────────────

  protected readonly greetingName = computed(() =>
    doctorGreetingName(this.authService.currentUser()?.displayName),
  );
  /** Según la hora de Bolivia, la misma que usa la franja. */
  protected readonly greeting = computed(() => greetingAt(clinicMinuteOf(this.now(), this.date())));
  protected readonly dateText = computed(() => longDate(this.date()));

  // ─── La jornada ────────────────────────────────────────────────────────────

  /** Falta la primera respuesta de algo que la franja necesita. */
  private readonly dayPending = computed(
    () => !settled(this.agenda()) || !settled(this.schedule()) || !settled(this.timeBlocks()),
  );
  /** La agenda falló y no hay nada anterior que mostrar. */
  protected readonly agendaError = computed(() => failedEmpty(this.agenda()));
  /** Mientras carga se ven los esqueletos: nunca se dice que no hay citas. */
  protected readonly dayLoading = computed(() => this.dayPending() && !this.agendaError());

  private readonly summary = computed<DaySummaryInput | null>(() => {
    const appointments = this.agenda().value;
    if (appointments === null || this.dayPending()) {
      return null;
    }
    return {
      date: this.date(),
      schedule: this.schedule().value,
      appointments,
      now: this.now(),
      // Con el día bloqueado, el titular no dice "Atiendes de…" (null = no cargaron).
      timeBlocks: this.timeBlocks().value,
    };
  });

  /** Lo mismo, con lo que cargó aparte de cada paciente (null = no cargó: no se afirma nada). */
  private readonly people = computed<DayInput | null>(() => {
    const summary = this.summary();
    if (!summary) {
      return null;
    }
    return { ...summary, balances: this.balances().value, briefs: this.briefs().value };
  });

  /** Las citas de hoy que se muestran, por hora y con su estado por reloj. */
  private readonly today = computed(() => {
    const summary = this.summary();
    return summary ? dayAppointments(summary.appointments, summary.date, summary.now) : [];
  });

  protected readonly headline = computed(() => {
    const summary = this.summary();
    return summary ? buildDayHeadline(summary) : null;
  });

  protected readonly week = computed(() => {
    const summary = this.summary();
    return summary ? buildWeek(summary) : null;
  });

  /** La línea de la próxima jornada; no repite el aviso de la semana vacía. */
  protected readonly nextDay = computed(() => {
    const summary = this.summary();
    const line = summary ? buildNextDayLine(summary) : null;
    return line?.kind === 'nothing' && this.week()?.empty ? null : line;
  });

  // ─── El bloque elegido ─────────────────────────────────────────────────────

  /** Lo que tocó el doctor: desde ahí la selección deja de seguir al reloj. */
  private readonly picked = signal<string | null>(null);
  /** Ancho de la franja en px; null hasta que se mide. */
  protected readonly bandWidth = signal<number | null>(null);
  /** La línea que oye el lector de pantalla; solo cambia cuando el doctor elige. */
  protected readonly announcement = signal('');

  protected readonly selectedId = computed<string | null>(() => {
    const people = this.people();
    if (!people) {
      return null;
    }
    const ids = new Set(this.today().map((a) => a.id));
    // La hoja abierta manda; después lo que tocó el doctor y lo que dice la URL.
    const chosen = [this.cita(), this.picked(), this.ver()].find(
      (id) => typeof id === 'string' && ids.has(id),
    );
    return chosen ?? defaultSelectedId(people);
  });

  protected readonly band = computed<DayBand | null>(() => {
    const people = this.people();
    if (!people) {
      return null;
    }
    return buildDayBand({
      ...people,
      timeBlocks: this.timeBlocks().value,
      maxPerRow: bandMaxPerRow(this.bandWidth()),
      selectedId: this.selectedId(),
    });
  });

  /** Sin horario y sin citas no hay franja: la semana pasa a ser la pieza principal. */
  protected readonly bandVisible = computed(
    () => this.dayLoading() || (this.band()?.rows.length ?? 0) > 0,
  );

  /** La cita elegida: como la dibuja la franja y como viene de la agenda. */
  protected readonly selected = computed(() => {
    const id = this.selectedId();
    const found = id === null ? undefined : this.today().find((a) => a.id === id);
    if (!found) {
      return null;
    }
    const view =
      findInBand(this.band(), found.id) ??
      toBandAppointment(found, patientFacts(this.people() ?? {}));
    return { view, item: found.item };
  });

  /** El panel solo existe si hay al menos una cita (o mientras carga, en gris). */
  protected readonly panelVisible = computed(() => this.dayLoading() || this.selected() !== null);

  private readonly panelAnchor = viewChild<ElementRef<HTMLElement>>('panelAnchor');

  // ─── Lo que se sabe del paciente elegido ───────────────────────────────────

  protected readonly selectedBrief = computed(() => {
    const patientId = this.selected()?.item.patientId ?? null;
    if (patientId === null) {
      return null;
    }
    return this.briefs().value?.find((b) => b.patientId === patientId) ?? null;
  });

  /**
   * Tras un fallo sigue en 'error' mientras reintenta: el "Reintentar" que se
   * tocó no sale de la pantalla. Una respuesta buena que no trae a este
   * paciente es 'missing': su ficha ya no está (la dieron de baja).
   */
  protected readonly briefState = computed<PanelLoadState>(() => {
    if (this.selectedBrief() !== null) {
      return 'ready';
    }
    const slot = this.briefs();
    if (slot.failed) {
      return 'error';
    }
    return slot.busy || slot.value === null ? 'loading' : 'missing';
  });

  /** Hay un pedido de fichas en curso: el "Reintentar" del panel dice "Reintentando…". */
  protected readonly briefsBusy = computed(() => this.briefs().busy);

  protected readonly balanceState = computed(() => loadState(this.balances()));

  private readonly selectedBalance = computed(() => {
    const patientId = this.selected()?.item.patientId ?? null;
    if (patientId === null) {
      return null;
    }
    return this.balances().value?.find((b) => b.patientId === patientId) ?? null;
  });

  /** Lo que debe; null si los saldos no cargaron. */
  protected readonly owed = computed(() =>
    this.balances().value === null ? null : Math.max(this.selectedBalance()?.balance ?? 0, 0),
  );

  /** Hoy ya se le registró un tratamiento; null si los saldos no cargaron. */
  protected readonly treatedToday = computed(() => {
    if (this.balances().value === null) {
      return null;
    }
    const last = this.selectedBalance()?.lastTreatmentAt ?? null;
    return last !== null && clinicToday(new Date(last)) === this.date();
  });

  // ─── Avisos bajo la franja ─────────────────────────────────────────────────

  /** La recarga falló: queda lo que ya se veía, con la hora en que se cargó. */
  protected readonly staleNotice = computed<Notice | null>(() => {
    const agenda = this.agenda();
    if (agenda.value === null || !agenda.failed) {
      return null;
    }
    const at = this.agendaLoadedAt();
    const time = clinicTime(clinicMinuteOf(at, clinicToday(new Date(at))));
    return {
      key: 'agenda',
      text: `No pudimos actualizar tu agenda. Lo que ves es de las ${time}.`,
      busy: agenda.busy,
    };
  });

  /** Sin horario, la franja usa un rango de respaldo; sin bloqueos, no se afirma "Libre" de más. */
  protected readonly dayNotices = computed<Notice[]>(() => {
    if (this.agenda().value === null) {
      return [];
    }
    const notices: Notice[] = [];
    if (failedEmpty(this.schedule())) {
      notices.push({
        key: 'schedule',
        text: 'No pudimos cargar tu horario de atención.',
        busy: this.schedule().busy,
      });
    }
    if (failedEmpty(this.timeBlocks())) {
      notices.push({
        key: 'timeBlocks',
        text: 'No pudimos cargar tus horarios bloqueados.',
        busy: this.timeBlocks().busy,
      });
    }
    return notices;
  });

  // ─── Para resolver hoy ─────────────────────────────────────────────────────

  protected readonly resolveEmptyText = RESOLVE_EMPTY_TEXT;

  /** Dos filas grises hasta saber qué hay: la lista no cambia de tamaño a medio leer. */
  protected readonly resolveLoading = computed(() => {
    if (!settled(this.balances())) {
      return true;
    }
    return !this.agendaError() && (this.dayPending() || !settled(this.briefs()));
  });

  protected readonly resolveRows = computed(() => {
    const people = this.people();
    return people ? buildResolveList(people) : [];
  });

  /** Lo que no se pudo revisar: sin eso no se afirma que no hay nada pendiente. */
  protected readonly resolveNotices = computed<Notice[]>(() => {
    const notices: Notice[] = [];
    if (failedEmpty(this.balances())) {
      notices.push({
        key: 'balances',
        text: 'No pudimos cargar los saldos.',
        busy: this.balances().busy,
      });
    }
    if (!this.agendaError() && failedEmpty(this.briefs())) {
      notices.push({
        key: 'briefs',
        text: 'No pudimos revisar los diagnósticos de hoy.',
        busy: this.briefs().busy,
      });
    }
    return notices;
  });

  protected readonly resolveEmpty = computed(
    () =>
      this.people() !== null &&
      this.resolveRows().length === 0 &&
      this.resolveNotices().length === 0,
  );

  /** La fila fija: lo que se debe en la clínica entera; null si los saldos no cargaron. */
  protected readonly receivable = computed(() => buildReceivable(this.balances().value));

  // ─── Hoja de detalle ───────────────────────────────────────────────────────

  /** La cita abierta en la hoja, si está entre las de hoy. */
  protected readonly detail = computed(() => {
    const id = this.cita();
    return id ? (this.today().find((a) => a.id === id)?.item ?? null) : null;
  });
  /** La hoja se abrió desde esta pantalla: cerrarla es volver atrás en el historial. */
  private openedHere = false;
  /** Desde dónde se abrió la hoja: al cerrarla, el foco vuelve ahí. */
  private opener: HTMLElement | null = null;

  constructor() {
    // La cita abierta en la hoja también queda elegida, y sigue así al cerrarla.
    effect(() => {
      const id = this.cita();
      if (id && this.today().some((a) => a.id === id)) {
        untracked(() => this.picked.set(id));
      }
    });
    // Al cerrarse la hoja, el teclado sigue donde estaba y no al principio de la página.
    effect(() => {
      const opener = this.opener;
      if (this.detail() === null && opener) {
        this.opener = null;
        afterNextRender(() => this.restoreFocus(opener), { injector: this.injector });
      }
    });
  }

  ngOnInit(): void {
    this.startDay();
    this.scheduleTick();
    const onVisibility = () => this.onVisibilityChange();
    this.document.addEventListener('visibilitychange', onVisibility);
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener('visibilitychange', onVisibility);
      clearTimeout(this.clock);
    });
  }

  // ─── Reloj y recarga ───────────────────────────────────────────────────────

  /** El próximo aviso cae al empezar el minuto, que es cuando cambia la marca de la hora. */
  private scheduleTick(): void {
    const wait = CLOCK_TICK_MS - (Date.now() % CLOCK_TICK_MS);
    this.clock = setTimeout(() => {
      this.syncClock();
      this.scheduleTick();
    }, wait);
  }

  /** Pone la hora; si cambió la fecha en Bolivia, el día se pide otra vez. */
  private syncClock(): void {
    const now = Date.now();
    if (clinicToday(new Date(now)) === this.date()) {
      this.now.set(now);
      return;
    }
    this.startDay();
  }

  private onVisibilityChange(): void {
    if (this.document.visibilityState !== 'visible') {
      return;
    }
    this.syncClock();
    if (Date.now() - this.loadedAt >= RELOAD_AFTER_MS) {
      this.loadAll();
    }
  }

  /** Un día nuevo: lo de ayer ya no vale, así que vuelve a verse en gris mientras carga. */
  private startDay(): void {
    const now = Date.now();
    this.now.set(now);
    this.date.set(clinicToday(new Date(now)));
    this.agenda.set(emptySlot());
    this.timeBlocks.set(emptySlot());
    this.briefs.set(emptySlot());
    this.picked.set(null);
    this.announcement.set('');
    this.loadAll();
  }

  /** Vuelve a pedir lo necesario; lo que ya se veía queda hasta que llegue la respuesta. */
  private loadAll(): void {
    this.loadedAt = Date.now();
    this.loadAgenda();
    this.loadSchedule();
    this.loadTimeBlocks();
    this.loadBalances();
  }

  private fetch<T>(
    key: SlotKey,
    slot: WritableSignal<Slot<T>>,
    source: Observable<T>,
    done?: () => void,
  ): void {
    this.requests[key]?.unsubscribe();
    slot.update((current) => ({ ...current, busy: true }));
    this.requests[key] = source.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (value) => {
        slot.set({ value, failed: false, busy: false });
        done?.();
        if (this.retried.delete(key)) {
          afterNextRender(() => this.keepFocus(), { injector: this.injector });
        }
      },
      // Un fallo no vacía lo que ya se veía, y su "Reintentar" sigue en el mismo lugar.
      error: () => {
        this.retried.delete(key);
        slot.update((current) => ({ ...current, failed: true, busy: false }));
      },
    });
  }

  /**
   * Cuando el reintento carga, su botón desaparece con el aviso: el foco pasa
   * al titular en vez de perderse al principio de la página.
   */
  private keepFocus(): void {
    const active = this.document.activeElement;
    if (active === null || active === this.document.body) {
      // Sin desplazar la página: en el celular el doctor sigue mirando lo que acaba de cargar.
      this.heading()?.nativeElement.focus({ preventScroll: true });
    }
  }

  private loadAgenda(): void {
    const from = this.date();
    this.fetch(
      'agenda',
      this.agenda,
      this.appointmentsService.getAgenda({ from, to: addClinicDays(from, WEEK_DAYS) }),
      () => {
        this.agendaLoadedAt.set(Date.now());
        this.loadBriefs();
      },
    );
  }

  private loadSchedule(): void {
    this.fetch('schedule', this.schedule, this.appointmentsService.getMySchedule());
  }

  private loadTimeBlocks(): void {
    const from = this.date();
    this.fetch(
      'timeBlocks',
      this.timeBlocks,
      this.appointmentsService.getTimeBlocks(from, addClinicDays(from, 1)),
    );
  }

  private loadBalances(): void {
    this.fetch('balances', this.balances, this.financesService.listPatients());
  }

  /** Antecedentes, diagnósticos y última visita de los pacientes de hoy. */
  private loadBriefs(): void {
    const items = this.agenda().value;
    if (items === null) {
      return;
    }
    const ids = todayPatientIds(items, this.date(), Date.now());
    if (ids.length === 0) {
      // Sin pacientes con ficha no hay nada que pedir.
      this.requests.briefs?.unsubscribe();
      this.briefs.set({ value: [], failed: false, busy: false });
      return;
    }
    // Con más pacientes que el tope, un pedido por lote; carga o falla como uno solo.
    const batches = inBatches(ids).map((batch) => this.patientsService.getBriefs(batch));
    this.fetch('briefs', this.briefs, forkJoin(batches).pipe(map((parts) => parts.flat())));
  }

  /** "Reintentar": mientras ya está pidiendo, otro toque no hace nada. */
  protected retry(key: SlotKey): void {
    if (!this.slots[key]().busy) {
      this.retried.add(key);
      this.loaders[key]();
    }
  }

  // ─── Elegir un bloque ──────────────────────────────────────────────────────

  /** El doctor tocó un bloque: queda elegido hasta salir de la pantalla. */
  protected pick(id: string): void {
    if (this.picked() !== id) {
      const changed = this.selectedId() !== id;
      this.picked.set(id);
      if (changed) {
        this.announcement.set(findInBand(this.band(), id)?.announcement ?? '');
      }
    }
    if (this.ver() !== id) {
      // Reemplaza la entrada del historial: recargar conserva al paciente y Atrás sale del Inicio.
      void this.router.navigate([], {
        queryParams: { ver: id },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    }
    if (this.viewport.isMobile()) {
      afterNextRender(() => this.revealPanel(), { injector: this.injector });
    }
  }

  /** En el celular el panel queda debajo de la franja: la página baja hasta él si no se ve. */
  private revealPanel(): void {
    const element = this.panelAnchor()?.nativeElement;
    if (typeof element?.scrollIntoView !== 'function') {
      return;
    }
    element.scrollIntoView({
      block: 'nearest',
      behavior: this.prefersReducedMotion() ? 'instant' : 'smooth',
    });
  }

  private prefersReducedMotion(): boolean {
    const view = this.document.defaultView;
    return (
      typeof view?.matchMedia === 'function' &&
      view.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  // ─── Hoja de detalle de la cita ────────────────────────────────────────────

  protected openDetail(id: string): void {
    this.openedHere = true;
    const active = this.document.activeElement;
    this.opener = active instanceof HTMLElement ? active : null;
    void this.router.navigate([], { queryParams: { cita: id }, queryParamsHandling: 'merge' });
  }

  /** Si lo que abrió la hoja ya no está (se canceló la última cita), el foco va al titular. */
  private restoreFocus(opener: HTMLElement): void {
    if (opener.isConnected) {
      opener.focus();
      return;
    }
    this.heading()?.nativeElement.focus({ preventScroll: true });
  }

  protected closeDetail(): void {
    if (this.openedHere) {
      this.openedHere = false;
      this.location.back();
      return;
    }
    void this.router.navigate([], {
      queryParams: { cita: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected onRegisterTreatment(patientId: string): void {
    this.openedHere = false;
    void this.router.navigate(['/dashboard/pacientes', patientId, 'tratamiento']);
  }

  /** Reprogramar se elige sobre la agenda, en el día de la cita. */
  protected onReschedule(appointment: AppointmentAgendaItem): void {
    this.openedHere = false;
    void this.router.navigate(['/dashboard/agenda'], {
      queryParams: { reprogramar: appointment.id },
    });
  }

  protected onCancelled(): void {
    const cancelledId = this.cita();
    this.closeDetail();
    this.toasts.show('Cita cancelada. El horario quedó libre.');
    // El bloque pasa a libre al instante, aunque la recarga tarde o falle.
    this.agenda.update((slot) => ({
      ...slot,
      value: slot.value?.filter((a) => a.id !== cancelledId) ?? null,
    }));
    this.loadAgenda();
  }

  protected onAttendanceChanged(appointment: AppointmentAgendaItem): void {
    this.agenda.update((slot) => ({
      ...slot,
      value: slot.value?.map((a) => (a.id === appointment.id ? appointment : a)) ?? null,
    }));
    // Una recarga que salió antes del cambio lo pisaría: se descarta y se pide de nuevo.
    if (this.agenda().busy) {
      this.loadAgenda();
    }
  }
}
