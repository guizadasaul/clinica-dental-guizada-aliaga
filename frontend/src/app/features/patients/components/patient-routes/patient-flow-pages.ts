import { ChangeDetectionStrategy, Component, Directive, computed, inject, input, signal, viewChild, type OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, firstValueFrom, forkJoin, of } from 'rxjs';
import { RegisterTreatmentComponent } from '../../../treatments/components/register-treatment/register-treatment';
import { QuoteBuilderComponent } from '../../../quotes/components/quote-builder/quote-builder';
import { PatientWizardComponent } from '../patient-wizard/patient-wizard';
import type { DentalExamMode } from '../patient-wizard/steps/step-odontogram/step-odontogram';
import { PatientInvitePanelComponent } from '../patient-invite-panel/patient-invite-panel';
import type { PatientWithUser } from '../../models/patient.model';
import { recordName } from '../../models/patient-name';
import { prefillFromGuest, type PatientPrefill } from '../../models/patient-prefill';
import { PatientsService } from '../../services/patients.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import type { AppointmentAgendaItem } from '../../../appointments/models/appointment.model';
import { UNSAVED_CHANGES_MESSAGE, type HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import type { InviteChannel } from '../../../patient-invites/services/patient-invites.service';
import { ToastService } from '../../../../shared/services/toast.service';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';

/**
 * Las pantallas de un paciente que antes se abrían encima de la lista con un
 * signal, ahora con su propia dirección (/dashboard/pacientes/:id/...): Atrás
 * vuelve a la ficha, recargar deja donde estabas y el nombre del paciente
 * siempre está a la vista. Cada una recibe la ficha del resolver.
 */

const BACK_TO_RECORD = 'Volver a la ficha';

/** Lo común: la ficha, su nombre y volver a ella. */
@Directive()
abstract class PatientFlowPage {
  protected readonly router = inject(Router);
  readonly record = input.required<PatientWithUser>();
  protected readonly name = computed(() => recordName(this.record()));
  protected readonly patientId = computed(() => this.record().patient?.id ?? '');
  protected readonly backLabel = BACK_TO_RECORD;

  protected backToRecord(): void {
    void this.router.navigate(['/dashboard/pacientes', this.patientId()]);
  }
}

@Component({
  selector: 'app-patient-treatment-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RegisterTreatmentComponent],
  template: `<app-register-treatment
    [patientId]="patientId()"
    [patientName]="name()"
    [backLabel]="backLabel"
    (done)="backToRecord()"
    (cancelled)="backToRecord()"
  />`,
})
export class PatientTreatmentPageComponent extends PatientFlowPage {}

@Component({
  selector: 'app-patient-quote-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [QuoteBuilderComponent],
  template: `<app-quote-builder
    [patientId]="patientId()"
    [patientName]="name()"
    [backLabel]="backLabel"
    (closed)="backToRecord()"
  />`,
})
export class PatientQuotePageComponent extends PatientFlowPage {}

/** Cómo se abre el examen dental: retomar la ficha a medias, uno nuevo o corregir el vigente. */
export type DiagnosisMode = 'registrar' | 'nuevo' | 'corregir';

@Component({
  selector: 'app-patient-diagnosis-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PatientWizardComponent],
  template: `<app-patient-wizard
    #wizard
    [existingPatientId]="patientId()"
    [existingPatient]="mode() === 'registrar' ? record().patient : null"
    [patientName]="name()"
    [startStep]="mode() === 'registrar' ? 1 : 4"
    [resume]="mode() === 'registrar'"
    [examMode]="examMode()"
    [backLabel]="backLabel"
    [finishLabel]="backLabel"
    (wizardComplete)="backToRecord()"
    (cancelled)="backToRecord()"
  />`,
})
export class PatientDiagnosisPageComponent extends PatientFlowPage implements HasUnsavedChanges {
  /** El asistente guarda por pasos: él sabe qué falta. */
  private readonly wizard = viewChild<PatientWizardComponent>('wizard');
  /** ?modo= de la URL. */
  readonly modo = input<string | undefined>(undefined);
  protected readonly mode = computed<DiagnosisMode>(() => {
    const value = this.modo();
    return value === 'registrar' || value === 'nuevo' ? value : 'corregir';
  });
  protected readonly examMode = computed<DentalExamMode>(() => (this.mode() === 'nuevo' ? 'new' : 'correct'));

  hasUnsavedChanges(): boolean {
    return this.wizard()?.hasUnsavedChanges() ?? false;
  }

  unsavedChangesMessage(): string {
    return this.wizard()?.unsavedChangesMessage() ?? UNSAVED_CHANGES_MESSAGE;
  }
}

const INVITE_SENT_MESSAGE: Record<InviteChannel, string> = {
  email: 'Correo enviado. El paciente recibirá el link de registro en su casilla.',
  whatsapp: 'Mensaje de WhatsApp listo para enviar.',
};

@Component({
  selector: 'app-patient-invite-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PatientInvitePanelComponent],
  template: `<app-patient-invite-panel
    [patientId]="patientId()"
    [initialFirstName]="record().patient?.firstName ?? ''"
    [initialLastNamePaternal]="record().patient?.lastNamePaternal ?? ''"
    [initialPhone]="record().patient?.phone ?? record().phone"
    [initialEmail]="record().email"
    [backLabel]="backLabel"
    (sent)="onSent($event)"
    (cancelled)="backToRecord()"
  />`,
})
export class PatientInvitePageComponent extends PatientFlowPage {
  private readonly toasts = inject(ToastService);

  protected onSent(channel: InviteChannel): void {
    this.toasts.show(INVITE_SENT_MESSAGE[channel]);
    this.backToRecord();
  }
}

/**
 * Paciente nuevo (/dashboard/pacientes/nuevo). Con ?usuario= completa la ficha
 * de alguien que ya reservó o tiene cuenta pero todavía no tiene ficha. Con
 * ?cita= es alguien a quien el doctor le dio hora sin ficha: empieza con lo que
 * se anotó, la cita se une a la ficha apenas existe, y al final se vuelve a ella.
 */
@Component({
  selector: 'app-new-patient-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PatientWizardComponent, PageHeaderComponent],
  templateUrl: './new-patient-page.html',
  styleUrl: './new-patient-page.scss',
})
export class NewPatientPageComponent implements HasUnsavedChanges, OnInit {
  private readonly router = inject(Router);
  private readonly appointmentsService = inject(AppointmentsService);
  private readonly patientsService = inject(PatientsService);
  private readonly toasts = inject(ToastService);
  /** El asistente guarda por pasos: él sabe qué falta. */
  private readonly wizard = viewChild<PatientWizardComponent>('wizard');
  /** ?usuario= de la URL. */
  readonly usuario = input<string | undefined>(undefined);
  /** ?cita= de la URL. */
  readonly cita = input<string | undefined>(undefined);

  protected readonly state = signal<'ready' | 'loading' | 'error'>('ready');
  protected readonly prefill = signal<PatientPrefill | null>(null);
  private readonly appointment = signal<AppointmentAgendaItem | null>(null);
  protected readonly backLabel = computed(() => (this.cita() ? 'Volver a la cita' : 'Volver a la lista'));
  protected readonly finishLabel = computed(() => (this.cita() ? 'Volver a la cita' : 'Ver su ficha'));

  ngOnInit(): void {
    if (this.cita()) {
      void this.loadAppointment();
    }
  }

  protected async loadAppointment(): Promise<void> {
    const id = this.cita();
    if (!id) {
      return;
    }
    this.state.set('loading');
    try {
      const { appointment, patients } = await firstValueFrom(
        forkJoin({
          appointment: this.appointmentsService.getOwn(id),
          // Solo para saber si el teléfono ya es de otro paciente.
          patients: this.patientsService.getAll().pipe(catchError(() => of([] as PatientWithUser[]))),
        }),
      );
      if (appointment.patientId) {
        // La ficha ya se hizo (se volvió atrás, o desde otra pantalla): no se repite.
        void this.router.navigate(['/dashboard/pacientes', appointment.patientId], { replaceUrl: true });
        return;
      }
      this.appointment.set(appointment);
      this.prefill.set(
        prefillFromGuest(
          {
            firstName: appointment.guestFirstName ?? '',
            lastNamePaternal: appointment.guestLastNamePaternal ?? '',
            phone: appointment.guestPhone ?? '',
          },
          patients,
        ),
      );
      this.state.set('ready');
    } catch {
      this.state.set('error');
    }
  }

  /** La ficha ya existe: la cita pasa a ser suya, aunque el doctor deje el resto para después. */
  protected async linkAppointment(patientId: string): Promise<void> {
    const id = this.cita();
    if (!id) {
      return;
    }
    try {
      await firstValueFrom(this.appointmentsService.linkPatient(id, patientId));
    } catch {
      this.toasts.show('La ficha quedó registrada, pero la cita no se unió. En la cita, elige «Ya tiene ficha».');
    }
  }

  hasUnsavedChanges(): boolean {
    return this.wizard()?.hasUnsavedChanges() ?? false;
  }

  unsavedChangesMessage(): string {
    return this.wizard()?.unsavedChangesMessage() ?? UNSAVED_CHANGES_MESSAGE;
  }

  protected finish(patientId: string | null): void {
    if (this.cita()) {
      this.goBack();
      return;
    }
    void this.router.navigate(patientId ? ['/dashboard/pacientes', patientId] : ['/dashboard/pacientes']);
  }

  /** A la lista de pacientes o, si vino de una cita, a esa cita en la agenda. */
  protected goBack(): void {
    const id = this.cita();
    if (!id) {
      void this.router.navigate(['/dashboard/pacientes']);
      return;
    }
    const start = this.appointment()?.appointmentDatetime;
    void this.router.navigate(['/dashboard/agenda'], {
      queryParams: { ...(start && { dia: clinicToday(new Date(start)) }), cita: id },
    });
  }
}
