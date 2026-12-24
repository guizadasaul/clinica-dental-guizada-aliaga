import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import type { Field } from '../../../../shared/validation/field';
import { normalizeFullName } from '../../../../shared/validation/full-name.validator';
import { isBareCallingCode } from '../../../../shared/validation/phone.validator';
import type { AdminDoctorDetail } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { DoctorDraft, type DoctorTitle } from './doctor-draft';

const EMAIL_TAKEN = 'Ya hay una cuenta con ese correo. Usa otro, o deja solo el teléfono.';
const CREATE_FAILED = 'No pudimos crear al doctor. Lo que escribiste sigue aquí; inténtalo de nuevo.';

/**
 * «Nuevo doctor»: solo lo que hace falta para crearlo e invitarlo. La foto, la
 * presentación, el color y el horario se cargan después, en su ficha, o los
 * carga el propio doctor en su perfil.
 */
@Component({
  selector: 'app-admin-doctor-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, PhoneInputComponent],
  templateUrl: './admin-doctor-form.html',
  styleUrl: './admin-doctor-form.scss',
})
export class AdminDoctorFormComponent {
  private readonly adminDoctorsService = inject(AdminDoctorsService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  readonly draft = input.required<DoctorDraft>();
  readonly created = output<AdminDoctorDetail>();
  readonly closed = output<void>();

  protected readonly titles: readonly DoctorTitle[] = ['Dr.', 'Dra.'];
  protected readonly submitting = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly titleMissing = computed(() => this.draft().attempted() && this.draft().title() === null);
  protected readonly contactMissing = computed(
    () => this.draft().attempted() && this.draft().contactMissing(),
  );

  protected readonly names = computed(() => {
    const draft = this.draft();
    return [
      { id: 'doctor-first-name', label: 'Nombre', field: draft.firstName },
      { id: 'doctor-paternal', label: 'Apellido paterno', field: draft.lastNamePaternal },
      { id: 'doctor-maternal', label: 'Apellido materno (opcional)', field: draft.lastNameMaternal },
    ];
  });

  protected tidy(target: Field<string>): void {
    if (target.value().trim()) {
      target.set(normalizeFullName(target.value()));
    }
    target.markTouched();
  }

  protected onPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.draft().phone.set(event.e164);
    this.draft().phoneOk.set(event.valid || isBareCallingCode(event.e164));
  }

  protected async submit(event: Event): Promise<void> {
    event.preventDefault();
    if (this.submitting()) {
      return;
    }
    if (!this.draft().check()) {
      this.focusFirstProblem();
      return;
    }
    this.submitting.set(true);
    this.error.set(null);
    try {
      const { doctor } = await firstValueFrom(this.adminDoctorsService.create(this.draft().toRequest()));
      this.created.emit(doctor);
    } catch (err) {
      this.error.set(err instanceof HttpErrorResponse && err.status === 409 ? EMAIL_TAKEN : CREATE_FAILED);
    } finally {
      this.submitting.set(false);
    }
  }

  /** El primer campo que falta o está mal, en el orden en que se leen. */
  private focusFirstProblem(): void {
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLElement>('[aria-invalid="true"], .form__group--error input')?.focus(),
      { injector: this.injector },
    );
  }
}
