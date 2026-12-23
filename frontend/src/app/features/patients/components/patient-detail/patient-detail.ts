import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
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
import type { PatientWithUser } from '../../models/patient.model';
import { recordName, recordPhone } from '../../models/patient-name';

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
 * presupuesto) y, debajo, sus radiografías, sus pagos, sus tratamientos y la
 * historia clínica.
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
  private readonly titles = inject(PanelTitleStrategy);

  /** La ficha con su cuenta, del resolver de la ruta. */
  readonly record = input.required<PatientWithUser>();
  /** ?radiografia=: la radiografía abierta en el visor. */
  readonly radiografia = input<string>();

  private readonly xrays = viewChild(PatientXraysComponent);
  private readonly financePanel = viewChild<PatientFinancePanelComponent>('financePanel');
  private readonly paymentsSection = viewChild<ElementRef<HTMLElement>>('payments');

  protected readonly patient = computed(() => this.record().patient!);
  protected readonly patientId = computed(() => this.patient().id);
  protected readonly name = computed(() => recordName(this.record()));
  protected readonly phone = computed(() => recordPhone(this.record()));
  protected readonly email = computed(() => this.record().email);
  /** Sin diagnóstico no se registran tratamientos ni se arma presupuesto (CLI-189). */
  protected readonly hasDiagnosis = computed(() => this.record().dentalExamsCount > 0);
  protected readonly hasAccount = computed(() => this.record().hasAccount);

  protected readonly callHref = computed(() => telHref(this.phone()));
  protected readonly whatsappHref = computed(() =>
    whatsappHref(this.phone(), `Hola ${this.patient().firstName}, te escribimos de la Clínica Guizada Aliaga.`),
  );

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
  }

  /** Radiografías elegidas y sin guardar: salir de la ficha avisa. */
  hasUnsavedChanges(): boolean {
    return this.xrays()?.hasUnsavedChanges() ?? false;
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
