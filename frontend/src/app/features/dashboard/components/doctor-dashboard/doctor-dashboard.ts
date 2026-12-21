import {
  Component,
  ChangeDetectionStrategy,
  DestroyRef,
  inject,
  input,
  signal,
  computed,
  OnInit,
} from '@angular/core';
import { DecimalPipe, Location } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { FinancesService } from '../../../finances/services/finances.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type { AppointmentAgendaItem } from '../../../appointments/models/appointment.model';
import { appointmentPatientLabel } from '../../../appointments/models/appointment-patient-label';
import { doctorGreetingName } from '../../doctor-greeting.util';
import { CLINIC_TIME_ZONE } from '../../../../shared/utils/clinic-date.util';
import { AppointmentDetailDialogComponent } from '../../../appointments/components/appointment-detail-dialog/appointment-detail-dialog';
import { telHref, whatsappHref } from '../../../../shared/utils/contact-links.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { ToastService } from '../../../../shared/services/toast.service';

/** Cuántos días (hoy incluido) abarca la KPI de citas próximas. */
const KPI_WEEK_DAYS = 7;

const TIME_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const TODAY_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** Un hueco entre dos citas se muestra desde este largo (CLI-267). */
const MIN_GAP_MINUTES = 15;
/** Cada cuánto se mueve "Ahora" en la jornada. */
const CLOCK_TICK_MS = 60_000;

function laPazDateString(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/La_Paz' }).format(date);
}

// Bolivia es UTC-4 fijo, sin horario de verano — sumar días de calendario en
// UTC es seguro (mismo truco que usa el backend, api/src/appointments).
function addDaysToDateString(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day));
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

/** Una KPI del inicio: `null` mientras carga o si falló (se muestra un guion). */
interface Kpis {
  readonly todayAppointments: number | null;
  readonly weekAppointments: number | null;
  readonly myPatients: number | null;
  readonly pendingBalance: number | null;
  readonly debtors: number | null;
}

interface AppointmentSlot {
  readonly id: string;
  readonly time: string;
  readonly patientName: string;
  readonly phone: string;
  /** Llamar y WhatsApp desde la jornada (null si la cita no tiene un teléfono usable). */
  readonly callHref: string | null;
  readonly whatsappHref: string | null;
  readonly noShow: boolean;
  /** CLI-267: lo que se le hace, cuánto dura y cuándo empieza y termina (ms). */
  readonly treatmentName: string | null;
  readonly durationMinutes: number;
  readonly start: number;
  readonly end: number;
}

type JourneyState = 'past' | 'now' | 'next' | 'later';

/** Las citas que se muestran en la jornada: las canceladas y los horarios en espera de pago, no. */
const JOURNEY_STATUSES = new Set(['confirmed', 'no_show', 'attended']);

/** La jornada del sillón (CLI-267): las citas del día con su estado y los huecos libres entre ellas. */
type JourneyEntry =
  | {
      readonly kind: 'appointment';
      readonly slot: AppointmentSlot;
      readonly state: JourneyState;
    }
  | { readonly kind: 'gap'; readonly key: string; readonly from: string; readonly minutes: number };

function durationLabel(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `${rest} min`;
  }
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

@Component({
  selector: 'app-doctor-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, RouterLink, AppointmentDetailDialogComponent, WhatsappIconComponent],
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

  /** ?cita= de la URL: la cita abierta en la hoja de detalle (Atrás la cierra). */
  readonly cita = input<string | undefined>(undefined);

  protected readonly user = this.authService.currentUser;

  protected readonly greetingName = computed(() => doctorGreetingName(this.user()?.displayName));

  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    if (hour < 12) {
      return 'Buenos días';
    }
    if (hour < 19) {
      return 'Buenas tardes';
    }
    return 'Buenas noches';
  });

  protected readonly today = computed(() => {
    const text = TODAY_FORMATTER.format(new Date());
    return text.charAt(0).toUpperCase() + text.slice(1);
  });

  /** Las citas de hoy tal como vienen de la agenda: las usa la hoja de detalle. */
  private readonly items = signal<AppointmentAgendaItem[]>([]);
  protected readonly appointments = computed(() => this.items().map((a) => this.toAppointmentSlot(a)));
  /** CLI-267: mientras carga no se dice que no hay citas. */
  protected readonly agendaLoading = signal(true);
  protected readonly agendaFailed = signal(false);

  /** La cita abierta en la hoja, si está entre las de hoy. */
  protected readonly detail = computed(() => {
    const id = this.cita();
    return id ? (this.items().find((a) => a.id === id) ?? null) : null;
  });
  /** La hoja se abrió desde esta pantalla: cerrarla es volver atrás en el historial. */
  private openedHere = false;

  /** Reloj de la jornada: mueve "Ahora" y "Siguiente" sin volver a pedir la agenda. */
  private readonly now = signal(Date.now());

  protected readonly durationLabel = durationLabel;

  protected readonly journey = computed<JourneyEntry[]>(() => {
    const now = this.now();
    const slots = [...this.appointments()].sort((a, b) => a.start - b.start);
    const nextId = slots.find((s) => s.start > now && !s.noShow)?.id;
    const entries: JourneyEntry[] = [];
    slots.forEach((slot, i) => {
      const previous = slots[i - 1];
      const gap = previous ? Math.round((slot.start - previous.end) / 60_000) : 0;
      if (gap >= MIN_GAP_MINUTES) {
        entries.push({
          kind: 'gap',
          key: `gap-${slot.id}`,
          from: TIME_FORMATTER.format(new Date(previous.end)),
          minutes: gap,
        });
      }
      entries.push({ kind: 'appointment', slot, state: journeyState(slot, now, nextId) });
    });
    return entries;
  });

  /** La frase bajo el saludo: cuántas citas tiene y a qué hora termina el día. */
  protected readonly dayLede = computed(() => {
    if (this.agendaLoading() || this.agendaFailed()) {
      return '';
    }
    const slots = this.appointments();
    if (slots.length === 0) {
      return 'Hoy no tienes citas en tu agenda.';
    }
    const end = Math.max(...slots.map((s) => s.end));
    const count = slots.length === 1 ? '1 cita' : `${slots.length} citas`;
    if (end <= this.now()) {
      return `Terminaste tu jornada: ${count} hoy.`;
    }
    return `${count} hoy · terminas a las ${TIME_FORMATTER.format(new Date(end))}.`;
  });

  /** KPIs básicas del inicio (CLI-205): cada una carga por su lado y falla sin afectar a las demás. */
  protected readonly kpis = signal<Kpis>({
    todayAppointments: null,
    weekAppointments: null,
    myPatients: null,
    pendingBalance: null,
    debtors: null,
  });

  constructor() {
    const clock = setInterval(() => this.now.set(Date.now()), CLOCK_TICK_MS);
    inject(DestroyRef).onDestroy(() => clearInterval(clock));
  }

  ngOnInit(): void {
    void this.loadTodayAgenda();
    void this.loadKpis();
  }

  private patchKpis(patch: Partial<Kpis>): void {
    this.kpis.update((current) => ({ ...current, ...patch }));
  }

  private async loadKpis(): Promise<void> {
    const from = laPazDateString(new Date());
    const myId = this.authService.currentUser()?.id;
    await Promise.all([
      firstValueFrom(
        this.appointmentsService.getAgenda({
          status: 'confirmed',
          from,
          to: addDaysToDateString(from, KPI_WEEK_DAYS),
        }),
      )
        .then((items) => this.patchKpis({ weekAppointments: items.length }))
        .catch(() => undefined),
      firstValueFrom(this.patientsService.getAll(myId ?? undefined))
        .then((patients) => this.patchKpis({ myPatients: patients.length }))
        .catch(() => undefined),
      firstValueFrom(this.financesService.listPatients())
        .then((patients) => {
          const owing = patients.filter((p) => p.balance > 0);
          this.patchKpis({
            pendingBalance: owing.reduce((sum, p) => sum + p.balance, 0),
            debtors: owing.length,
          });
        })
        .catch(() => undefined),
    ]);
  }

  private async loadTodayAgenda(): Promise<void> {
    const from = laPazDateString(new Date());
    const to = addDaysToDateString(from, 1);
    try {
      const result = await firstValueFrom(this.appointmentsService.getAgenda({ from, to }));
      const shown = result.filter((a) => JOURNEY_STATUSES.has(a.status));
      this.items.set(shown);
      this.agendaFailed.set(false);
      // Las mismas que se ven en la jornada (y que cuenta el saludo): también las ya atendidas.
      this.patchKpis({ todayAppointments: shown.length });
    } catch {
      this.items.set([]);
      this.agendaFailed.set(true);
    } finally {
      this.agendaLoading.set(false);
    }
  }

  private toAppointmentSlot(a: AppointmentAgendaItem): AppointmentSlot {
    const patientName = appointmentPatientLabel(a);
    const start = new Date(a.appointmentDatetime).getTime();
    const phone = a.patientPhone ?? a.guestPhone ?? null;
    const time = TIME_FORMATTER.format(start);
    const firstName = patientName.split(' ')[0];
    return {
      id: a.id,
      time,
      patientName,
      phone: phone ?? '—',
      callHref: telHref(phone),
      whatsappHref: whatsappHref(
        phone,
        `Hola ${firstName}, te escribimos de la Clínica Guizada Aliaga por tu cita de hoy a las ${time}.`,
      ),
      noShow: a.status === 'no_show',
      treatmentName: a.treatmentName,
      durationMinutes: a.durationMinutes,
      start,
      end: start + a.durationMinutes * 60_000,
    };
  }

  // ─── Hoja de detalle de la cita ────────────────────────────────────────────

  protected openDetail(id: string): void {
    this.openedHere = true;
    void this.router.navigate([], { queryParams: { cita: id } });
  }

  protected closeDetail(): void {
    if (this.openedHere) {
      this.openedHere = false;
      this.location.back();
      return;
    }
    void this.router.navigate([], { queryParams: { cita: null }, replaceUrl: true });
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
    this.closeDetail();
    this.toasts.show('Cita cancelada. El horario quedó libre.');
    void this.loadTodayAgenda();
  }

  protected onAttendanceChanged(appointment: AppointmentAgendaItem): void {
    this.items.update((list) => list.map((a) => (a.id === appointment.id ? appointment : a)));
  }
}

function journeyState(slot: AppointmentSlot, now: number, nextId: string | undefined): JourneyState {
  if (slot.end <= now || slot.noShow) {
    return 'past';
  }
  if (slot.start <= now) {
    return 'now';
  }
  return slot.id === nextId ? 'next' : 'later';
}
