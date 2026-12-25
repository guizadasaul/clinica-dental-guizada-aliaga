import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { catchError, firstValueFrom, throwError } from 'rxjs';
import { UNSAVED_CHANGES_MESSAGE, type HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import { ToastService } from '../../../../shared/services/toast.service';
import { PatientsListComponent } from '../../../patients/components/patients-list/patients-list';
import { DoctorCardComponent, type DoctorCardState } from '../../../settings/components/doctor-card/doctor-card';
import { DoctorRowsComponent } from '../../../settings/components/doctor-rows/doctor-rows';
import type { DoctorProfile, UpdateDoctorRowsRequest } from '../../../settings/models/doctor-profile.model';
import type { AdminDoctorDetail } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { DOCTOR_STATUS_LABEL, doctorStatus, type DoctorStatus } from '../../utils/doctor-status';
import { AdminDoctorAssistantAccessComponent } from '../admin-doctor-assistant-access/admin-doctor-assistant-access';
import { AdminDoctorWhatsappComponent } from '../admin-doctor-whatsapp/admin-doctor-whatsapp';

export type DoctorFileTab = 'data' | 'patients';

const CARD_STATE: Readonly<Record<DoctorStatus, DoctorCardState>> = {
  active: { icon: 'public', text: 'Visible en la web para reservar', on: true },
  hidden: { icon: 'public_off', text: DOCTOR_STATUS_LABEL.hidden, on: false },
  pending: { icon: 'schedule', text: DOCTOR_STATUS_LABEL.pending, on: false },
  inactive: { icon: 'person_off', text: DOCTOR_STATUS_LABEL.inactive, on: false },
};

const SAVE_FAILED = 'No pudimos guardar el cambio. Lo que escribiste sigue aquí; inténtalo de nuevo.';
const EMAIL_TAKEN = 'Ya hay una cuenta con ese correo. Escribe otro o cancela.';
const DEACTIVATED = 'Este doctor está dado de baja: vuelve a habilitarlo para cambiar sus datos.';

/** El 409 de la API es el correo repetido o un doctor que otro acaba de dar de baja. */
function saveErrorMessage(err: unknown): string {
  if (!(err instanceof HttpErrorResponse) || err.status !== 409) {
    return SAVE_FAILED;
  }
  const message = (err.error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.includes('dado de baja') ? DEACTIVATED : EMAIL_TAKEN;
}

/**
 * La ficha de un doctor en el panel del administrador: la misma tarjeta y las
 * mismas filas que el doctor ve en «Mi perfil», más lo que solo decide el
 * administrador (correo, foto, lugar en la lista, reserva web, el asistente por
 * WhatsApp, el permiso de administrador en el asistente y la baja), y sus
 * pacientes en la otra pestaña.
 */
@Component({
  selector: 'app-admin-doctor-file',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    DoctorCardComponent,
    DoctorRowsComponent,
    PatientsListComponent,
    AdminDoctorWhatsappComponent,
    AdminDoctorAssistantAccessComponent,
  ],
  templateUrl: './admin-doctor-file.html',
  styleUrl: './admin-doctor-file.scss',
})
export class AdminDoctorFileComponent implements HasUnsavedChanges {
  private readonly adminDoctorsService = inject(AdminDoctorsService);
  private readonly toasts = inject(ToastService);

  readonly doctorId = input.required<string>();
  readonly tab = input<DoctorFileTab>('data');
  readonly tabChange = output<DoctorFileTab>();
  /** El doctor cambió (sus datos, la baja): la lista se actualiza sin recargar. */
  readonly changed = output<AdminDoctorDetail>();
  readonly invite = output<void>();
  readonly closed = output<void>();

  private readonly rows = viewChild(DoctorRowsComponent);

  protected readonly doctor = signal<AdminDoctorDetail | null>(null);
  protected readonly loadFailed = signal(false);
  protected readonly status = computed(() => {
    const doctor = this.doctor();
    return doctor ? doctorStatus(doctor) : null;
  });
  protected readonly cardState = computed(() => {
    const status = this.status();
    return status ? CARD_STATE[status] : null;
  });

  protected readonly confirming = signal(false);
  protected readonly busy = signal(false);
  protected readonly accessError = signal<string | null>(null);

  protected readonly persist = (changes: UpdateDoctorRowsRequest) =>
    this.adminDoctorsService
      .update(this.doctorId(), changes)
      .pipe(catchError((err: unknown) => throwError(() => ({ error: { message: saveErrorMessage(err) } }))));

  constructor() {
    effect(() => {
      const id = this.doctorId();
      untracked(() => this.load(id));
    });
  }

  hasUnsavedChanges(): boolean {
    return this.rows()?.hasUnsavedChanges() ?? false;
  }

  protected retry(): void {
    this.load(this.doctorId());
  }

  protected onSaved(updated: DoctorProfile): void {
    this.apply(updated as AdminDoctorDetail);
  }

  /** «Volver a doctores»: con una fila a medio cambiar, pregunta antes de perderla. */
  protected close(): void {
    if (this.mayDiscard()) {
      this.closed.emit();
    }
  }

  protected showTab(tab: DoctorFileTab): void {
    if (tab !== this.tab() && this.mayDiscard()) {
      this.tabChange.emit(tab);
    }
  }

  protected async deactivate(): Promise<void> {
    await this.changeAccess(
      () => firstValueFrom(this.adminDoctorsService.deactivate(this.doctorId())),
      'Doctor dado de baja.',
      'No pudimos dar de baja al doctor. Inténtalo de nuevo.',
    );
  }

  protected async reactivate(): Promise<void> {
    await this.changeAccess(
      () => firstValueFrom(this.adminDoctorsService.reactivate(this.doctorId())),
      'Doctor habilitado de nuevo.',
      'No pudimos volver a habilitar al doctor. Inténtalo de nuevo.',
    );
  }

  private async changeAccess(
    request: () => Promise<AdminDoctorDetail>,
    done: string,
    failed: string,
  ): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.accessError.set(null);
    try {
      this.apply(await request());
      this.confirming.set(false);
      this.toasts.show(done);
    } catch {
      this.accessError.set(failed);
    } finally {
      this.busy.set(false);
    }
  }

  /** Al aceptar, la fila se cierra: la guarda de la ruta no vuelve a preguntar. */
  private mayDiscard(): boolean {
    if (!this.hasUnsavedChanges()) {
      return true;
    }
    const accepted = globalThis.confirm(UNSAVED_CHANGES_MESSAGE);
    if (accepted) {
      this.rows()?.discard();
    }
    return accepted;
  }

  private apply(doctor: AdminDoctorDetail): void {
    this.doctor.set(doctor);
    this.changed.emit(doctor);
  }

  private load(id: string): void {
    this.doctor.set(null);
    this.loadFailed.set(false);
    this.confirming.set(false);
    this.accessError.set(null);
    this.adminDoctorsService.getById(id).subscribe({
      next: (doctor) => {
        if (id === this.doctorId()) {
          this.doctor.set(doctor);
        }
      },
      error: () => this.loadFailed.set(id === this.doctorId()),
    });
  }
}
