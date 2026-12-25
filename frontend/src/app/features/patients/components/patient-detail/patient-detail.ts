import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, map, of, switchMap } from 'rxjs';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { telHref, whatsappHref } from '../../../../shared/utils/contact-links.util';
import { PanelTitleStrategy } from '../../../../shared/services/panel-title.strategy';
import type { HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type { PatientAppointment } from '../../../appointments/models/appointment.model';
import { PatientFinancePanelComponent } from '../../../finances/components/patient-finance-panel/patient-finance-panel';
import { PatientXraysComponent } from '../../../xrays/components/patient-xrays/patient-xrays';
import { TreatmentHistoryComponent } from '../../../treatments/components/treatment-history/treatment-history';
import { ClinicalRecordViewComponent } from '../clinical-record-view/clinical-record-view';
import {
  changesDiagnosis,
  changesPatientContact,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { PatientsService } from '../../services/patients.service';
import type { Patient, PatientWithUser } from '../../models/patient.model';
import { recordName, recordPhone } from '../../models/patient-name';
import { formatPhone } from '../../../../shared/validation/phone.validator';
import { PatientPhoneComponent } from '../patient-phone/patient-phone';

const NEXT_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'America/La_Paz',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

type NextState = { status: 'loading' } | { status: 'ready'; next: PatientAppointment | null } | { status: 'error' };

/**
 * La ficha de un paciente (/dashboard/pacientes/:id): lo que el doctor hace
 * con él, en un solo lugar. Arriba, llamar o escribirle, su próxima cita y
 * cuánto debe; después, las acciones (registrar tratamiento, agendar, cobrar,
 * presupuesto) y, debajo, su historia clínica a la vista, sus radiografías, sus
 * pagos y sus tratamientos.
 * Antes cada cosa era una pantalla suelta sin el nombre del paciente.
 */
@Component({
  selector: 'app-patient-detail',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DecimalPipe,
    RouterLink,
    PageHeaderComponent,
    WhatsappIconComponent,
    PatientPhoneComponent,
    PatientXraysComponent,
    PatientFinancePanelComponent,
    TreatmentHistoryComponent,
    ClinicalRecordViewComponent,
  ],
  templateUrl: './patient-detail.html',
  styleUrl: './patient-detail.scss',
})
export class PatientDetailComponent implements HasUnsavedChanges {
  private readonly router = inject(Router);
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly patientsService = inject(PatientsService);
  private readonly titles = inject(PanelTitleStrategy);
  private readonly destroyRef = inject(DestroyRef);

  /** La ficha con su cuenta, del resolver de la ruta. */
  readonly record = input.required<PatientWithUser>();
  /** ?radiografia=: la radiografía abierta en el visor. */
  readonly radiografia = input<string>();

  private readonly xrays = viewChild(PatientXraysComponent);
  private readonly financePanel = viewChild<PatientFinancePanelComponent>('financePanel');
  private readonly paymentsSection = viewChild<ElementRef<HTMLElement>>('payments');

  /**
   * La ficha que se muestra: la de la ruta, o la que se volvió a leer porque
   * el asistente la cambió con esta pantalla abierta. Otra ruta la reemplaza.
   */
  private readonly current = linkedSignal(() => this.record());

  protected readonly patient = computed(() => this.current().patient!);
  protected readonly patientId = computed(() => this.patient().id);
  protected readonly name = computed(() => recordName(this.current()));
  protected readonly phone = computed(() => recordPhone(this.current()));
  protected readonly phoneShared = computed(() => this.patient().phoneShared ?? false);
  protected readonly email = computed(() => this.current().email);
  /** Sin diagnóstico no se registran tratamientos ni se arma presupuesto (CLI-189). */
  protected readonly hasDiagnosis = computed(() => this.current().dentalExamsCount > 0);
  protected readonly hasAccount = computed(() => this.current().hasAccount);

  /** Sin teléfono propio (un niño), a quién se llama: su contacto de emergencia. */
  protected readonly relative = computed(() => {
    const p = this.patient();
    if (this.phone() || !p.emergencyContactPhone) {
      return null;
    }
    const name = [p.emergencyContactFirstName, p.emergencyContactLastName].filter(Boolean).join(' ');
    const relationship = p.emergencyContactRelationship ? ` (${p.emergencyContactRelationship})` : '';
    return {
      phone: p.emergencyContactPhone,
      firstName: p.emergencyContactFirstName ?? '',
      label: [`${name}${relationship}`.trim(), formatPhone(p.emergencyContactPhone)].filter(Boolean).join(', '),
    };
  });

  protected readonly callHref = computed(() => telHref(this.phone() ?? this.relative()?.phone));
  protected readonly whatsappHref = computed(() => {
    const relative = this.relative();
    const firstName = this.patient().firstName;
    return relative
      ? whatsappHref(
          relative.phone,
          `Hola ${relative.firstName}, te escribimos de la Clínica Guizada Aliaga por ${firstName}.`,
        )
      : whatsappHref(this.phone(), `Hola ${firstName}, te escribimos de la Clínica Guizada Aliaga.`);
  });

  /** Saldo total, como lo calcula el panel de pagos (null mientras carga). */
  protected readonly balance = signal<number | null>(null);

  protected readonly nextAppointment = toSignal(
    toObservable(this.patientId).pipe(
      switchMap((id) =>
        this.appointmentsService.getPatientAppointments(id).pipe(
          map((overview): NextState => ({ status: 'ready', next: overview.upcoming[0] ?? null })),
          catchError(() => of<NextState>({ status: 'error' })),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as NextState },
  );

  protected readonly nextLabel = computed(() => {
    const state = this.nextAppointment();
    if (state.status !== 'ready' || !state.next) {
      return null;
    }
    const text = NEXT_FORMATTER.format(new Date(state.next.appointmentDatetime));
    const doctor = state.next.doctorName ? ` con ${state.next.doctorName}` : '';
    return `${text.charAt(0).toUpperCase()}${text.slice(1)}${doctor}`;
  });

  constructor() {
    // La pestaña del navegador dice de quién es la ficha. Abrir o cerrar una
    // radiografía cambia la URL, y el router vuelve a poner el título de la ruta.
    effect(() => {
      const name = this.name();
      this.radiografia();
      untracked(() => this.titles.setPageTitle(name));
    });
    // El asistente cambió su teléfono o su correo, o le guardó el primer
    // diagnóstico (que habilita registrar tratamientos): los botones de
    // arriba salen de la ficha, así que se vuelve a leer.
    onAssistantAction(
      (kind) => changesPatientContact(kind) || changesDiagnosis(kind),
      () => this.reloadRecord(),
    );
  }

  private reloadRecord(): void {
    this.patientsService
      .getById(this.patientId())
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (record) => {
          // Llegó tarde: mientras tanto se abrió la ficha de otro paciente.
          if (record.patient?.id === this.patientId()) {
            this.current.set(record);
          }
        },
        // Si falla, queda la ficha que ya se veía.
        error: () => undefined,
      });
  }

  /** Radiografías elegidas y sin guardar: salir de la ficha avisa. */
  hasUnsavedChanges(): boolean {
    return this.xrays()?.hasUnsavedChanges() ?? false;
  }

  /** El teléfono nuevo se ve arriba y en la historia clínica, sin volver a pedir la ficha. */
  protected onPhoneSaved(updated: Patient): void {
    this.current.update((record) => ({
      ...record,
      phone: updated.phone,
      patient: { ...record.patient!, ...updated },
    }));
  }

  protected backToList(): void {
    void this.router.navigate(['/dashboard/pacientes']);
  }

  /** "Cobrar": baja a los pagos con el registro de pago abierto. */
  protected charge(): void {
    this.financePanel()?.startPaying();
    this.paymentsSection()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}
