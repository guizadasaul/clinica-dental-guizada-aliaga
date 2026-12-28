import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { AppointmentsService } from '../../services/appointments.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import type { AppointmentAgendaItem } from '../../models/appointment.model';
import { appointmentPatientLabel } from '../../models/appointment-patient-label';
import { patientPickerOptions } from '../../models/patient-picker-options';
import { findPatientByPhone } from '../../../patients/models/patient-prefill';
import type { PatientWithUser } from '../../../patients/models/patient.model';
import { AuthService } from '../../../../auth/application/auth.service';
import { CatalogPickerComponent } from '../../../../shared/ui/catalog-picker/catalog-picker';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { telHref, whatsappHref } from '../../../../shared/utils/contact-links.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';

const TIME_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const WHEN_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
});

const SOURCE_LABELS: Record<string, string> = {
  doctor: 'Agendada por el doctor',
  public_web: 'Consulta reservada por la web',
  whatsapp: 'Reservada por WhatsApp',
};

/**
 * Detalle de un turno propio en la agenda (CLI-151), con sus acciones:
 * registrar un tratamiento al paciente (solo si ya tiene diagnóstico; el
 * backend también lo exige), reprogramar (lo resuelve la agenda con un click
 * en el horario nuevo) y cancelar (con confirmación y motivo). Una cita
 * pasada permite registrar el tratamiento y marcar "No asistió" (CLI-208).
 * Si la persona todavía no tiene ficha, se registra desde acá o se une a la
 * que ya tenía.
 */
@Component({
  selector: 'app-appointment-detail-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, WhatsappIconComponent, CatalogPickerComponent],
  templateUrl: './appointment-detail-dialog.html',
  styleUrl: './appointment-detail-dialog.scss',
})
export class AppointmentDetailDialogComponent {
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly patientsService = inject(PatientsService);
  private readonly authService = inject(AuthService);
  private readonly scrollLock = inject(ScrollLockService);

  readonly appointment = input.required<AppointmentAgendaItem>();

  readonly registerTreatment = output<string>();
  readonly reschedule = output<AppointmentAgendaItem>();
  readonly cancelled = output<AppointmentAgendaItem>();
  /** CLI-208: se marcó o se deshizo "No asistió". */
  readonly attendanceChanged = output<AppointmentAgendaItem>();
  /** La cita, que no tenía ficha, ya es de un paciente. */
  readonly linked = output<AppointmentAgendaItem>();
  readonly closed = output<void>();

  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');

  protected readonly patient = computed(() => appointmentPatientLabel(this.appointment()));
  protected readonly phone = computed(
    () => this.appointment().patientPhone ?? this.appointment().guestPhone,
  );
  protected readonly when = computed(() => {
    const text = WHEN_FORMATTER.format(new Date(this.appointment().appointmentDatetime));
    return `${text.charAt(0).toUpperCase()}${text.slice(1)} · ${this.appointment().durationMinutes} min`;
  });
  protected readonly origin = computed(() => SOURCE_LABELS[this.appointment().source] ?? 'Reserva');
  protected readonly callHref = computed(() => telHref(this.phone()));
  /** WhatsApp con el saludo y la cita ya escritos (sin emoji: wa.me los rompe). */
  protected readonly whatsappHref = computed(() => {
    const first = this.patient().split(' ')[0];
    const when = TIME_FORMATTER.format(new Date(this.appointment().appointmentDatetime));
    return whatsappHref(
      this.phone(),
      `Hola ${first}, te escribimos de la Clínica Guizada Aliaga por tu cita del ${when}.`,
    );
  });
  /** Solo una cita futura y confirmada se puede mover o cancelar. */
  protected readonly editable = computed(
    () =>
      this.appointment().status === 'confirmed' &&
      new Date(this.appointment().appointmentDatetime).getTime() > Date.now(),
  );

  /** CLI-208: ya pasó — se puede marcar (si está confirmada) o deshacer "No asistió". */
  protected readonly isPast = computed(
    () => new Date(this.appointment().appointmentDatetime).getTime() <= Date.now(),
  );
  protected readonly isNoShow = computed(() => this.appointment().status === 'no_show');
  protected readonly canMarkNoShow = computed(
    () => this.isPast() && this.appointment().status === 'confirmed',
  );
  protected readonly savingAttendance = signal(false);

  /** Paso de confirmación de "Cancelar cita". */
  protected readonly confirmingCancel = signal(false);
  protected readonly reason = signal('');
  protected readonly cancelling = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Si el paciente ya tiene diagnóstico: sin él no se puede registrar un tratamiento. */
  protected readonly diagnosis = signal<'loading' | 'ready' | 'missing' | 'error'>('loading');

  /** «Ya tiene ficha»: se está eligiendo de qué paciente es la cita. */
  protected readonly linking = signal(false);
  protected readonly savingLink = signal(false);
  protected readonly linkPatientId = signal<string | null>(null);
  /** null: no se pudieron cargar; undefined: cargando. */
  private readonly patients = signal<readonly PatientWithUser[] | null | undefined>(undefined);
  protected readonly patientsLoading = computed(() => this.patients() === undefined);
  protected readonly patientsFailed = computed(() => this.patients() === null);
  protected readonly patientOptions = computed(() =>
    patientPickerOptions(this.patients() ?? [], this.authService.currentUser()?.id ?? null),
  );

  constructor() {
    effect(() => {
      const patientId = this.appointment().patientId;
      if (patientId) {
        void this.checkDiagnosis(patientId);
      }
    });
    this.scrollLock.lock();
    inject(DestroyRef).onDestroy(() => this.scrollLock.unlock());
    afterNextRender(() => this.panel()?.nativeElement.focus());
  }

  private async checkDiagnosis(patientId: string): Promise<void> {
    this.diagnosis.set('loading');
    try {
      const exam = await firstValueFrom(this.patientsService.getCurrentDentalExam(patientId));
      if (this.appointment().patientId === patientId) {
        this.diagnosis.set(exam ? 'ready' : 'missing');
      }
    } catch {
      if (this.appointment().patientId === patientId) {
        this.diagnosis.set('error');
      }
    }
  }

  /** Abre la lista de pacientes, con el que ya tiene ese teléfono elegido. */
  protected async startLinking(): Promise<void> {
    this.linking.set(true);
    this.error.set(null);
    this.patients.set(undefined);
    try {
      const patients = await firstValueFrom(this.patientsService.getAll());
      this.patients.set(patients);
      this.linkPatientId.set(findPatientByPhone(patients, this.phone() ?? '')?.patient?.id ?? null);
    } catch {
      this.patients.set(null);
    }
  }

  protected stopLinking(): void {
    this.linking.set(false);
    this.error.set(null);
  }

  protected async confirmLink(): Promise<void> {
    const patientId = this.linkPatientId();
    if (!patientId || this.savingLink()) {
      return;
    }
    this.savingLink.set(true);
    this.error.set(null);
    try {
      const updated = await firstValueFrom(
        this.appointmentsService.linkPatient(this.appointment().id, patientId),
      );
      this.linking.set(false);
      this.linked.emit(updated);
    } catch (err) {
      this.error.set(apiMessage(err) ?? 'No pudimos unir la cita a su ficha. Prueba de nuevo.');
    } finally {
      this.savingLink.set(false);
    }
  }

  protected onRegisterTreatment(): void {
    const patientId = this.appointment().patientId;
    if (patientId && this.diagnosis() === 'ready') {
      this.registerTreatment.emit(patientId);
    }
  }

  protected onReschedule(): void {
    this.reschedule.emit(this.appointment());
  }

  protected askCancel(): void {
    this.confirmingCancel.set(true);
    this.error.set(null);
  }

  protected keepAppointment(): void {
    this.confirmingCancel.set(false);
    this.reason.set('');
  }

  protected onReasonInput(event: Event): void {
    this.reason.set((event.target as HTMLTextAreaElement).value);
  }

  protected async confirmCancel(): Promise<void> {
    if (this.cancelling()) {
      return;
    }
    this.cancelling.set(true);
    this.error.set(null);
    try {
      const cancelled = await firstValueFrom(
        this.appointmentsService.cancelByDoctor(
          this.appointment().id,
          this.reason().trim() || undefined,
        ),
      );
      this.cancelled.emit(cancelled);
    } catch {
      this.error.set('No pudimos cancelar la cita. Prueba de nuevo.');
    } finally {
      this.cancelling.set(false);
    }
  }

  protected async changeAttendance(): Promise<void> {
    if (this.savingAttendance()) {
      return;
    }
    this.savingAttendance.set(true);
    this.error.set(null);
    const id = this.appointment().id;
    try {
      const updated = await firstValueFrom(
        this.isNoShow()
          ? this.appointmentsService.undoNoShow(id)
          : this.appointmentsService.markNoShow(id),
      );
      this.attendanceChanged.emit(updated);
    } catch {
      this.error.set('No pudimos guardar el cambio. Prueba de nuevo.');
    } finally {
      this.savingAttendance.set(false);
    }
  }

  protected close(): void {
    this.closed.emit();
  }

  /** Cierra solo si el click cae en el fondo oscuro, no dentro del panel. */
  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }
}
