import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { ToastService } from '../../../../shared/services/toast.service';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { formatPhone, isBareCallingCode } from '../../../../shared/validation/phone.validator';
import { PatientsService } from '../../services/patients.service';
import type { Patient } from '../../models/patient.model';

/**
 * El teléfono en la ficha: verlo, cambiarlo o quitarlo. Un número es de una
 * sola persona, porque con él el asistente reconoce a quien escribe; el de la
 * mamá o el papá va en el contacto de emergencia. Si quedó repetido de antes,
 * lo avisa hasta que se corrija.
 */
@Component({
  selector: 'app-patient-phone',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhoneInputComponent],
  templateUrl: './patient-phone.html',
  styleUrl: './patient-phone.scss',
})
export class PatientPhoneComponent {
  private readonly patientsService = inject(PatientsService);
  private readonly toasts = inject(ToastService);

  readonly patientId = input.required<string>();
  readonly phone = input.required<string | null>();
  /** El mismo número está en otra ficha. */
  readonly shared = input(false);
  /** La ficha como quedó, con el teléfono nuevo o sin él. */
  readonly saved = output<Patient>();

  protected readonly display = computed(() => formatPhone(this.phone()));

  protected readonly editing = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly draft = signal('');
  private readonly draftValid = signal(true);

  protected edit(): void {
    this.draft.set(this.phone() ?? '');
    this.draftValid.set(true);
    this.error.set(null);
    this.editing.set(true);
  }

  protected cancel(): void {
    this.editing.set(false);
  }

  protected onChanged(event: { e164: string; valid: boolean }): void {
    this.draft.set(event.e164);
    this.draftValid.set(event.valid);
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    if (isBareCallingCode(this.draft())) {
      this.error.set('Escribe el número.');
      return;
    }
    if (!this.draftValid()) {
      this.error.set('Revisa el número: no está completo.');
      return;
    }
    if (await this.persist(this.draft())) {
      this.toasts.show('Teléfono guardado.');
    }
  }

  protected async remove(): Promise<void> {
    const previous = this.phone();
    if (await this.persist(null)) {
      this.toasts.show('Teléfono quitado de la ficha.', { undo: () => this.restore(previous) });
    }
  }

  private async restore(phone: string | null): Promise<void> {
    if (!(await this.persist(phone))) {
      // El formulario ya está cerrado: el motivo va en el aviso.
      this.toasts.show(this.error() ?? 'No se pudo deshacer.');
    }
  }

  private async persist(phone: string | null): Promise<boolean> {
    if (this.saving()) {
      return false;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const patient = await firstValueFrom(this.patientsService.updatePatient(this.patientId(), { phone }));
      this.saved.emit(patient);
      this.editing.set(false);
      return true;
    } catch (err) {
      this.error.set(apiMessage(err) ?? 'No pudimos guardar el teléfono. Intenta de nuevo.');
      return false;
    } finally {
      this.saving.set(false);
    }
  }
}
