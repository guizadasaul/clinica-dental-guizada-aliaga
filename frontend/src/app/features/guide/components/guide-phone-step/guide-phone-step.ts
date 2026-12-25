import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { formatPhone, isBareCallingCode } from '../../../../shared/validation/phone.validator';
import { contactChangeHref } from '../../../appointments/utils/patient-whatsapp';
import { PatientsService } from '../../../patients/services/patients.service';
import { DoctorProfileService } from '../../../settings/services/doctor-profile.service';
import { GUIDE_PLACE, type GuideRole } from '../../guide.model';

/** ask: falta el número · confirm: ¿es este? · shared: también está en otra ficha. */
type PhoneView = 'ask' | 'confirm' | 'shared';

/**
 * Paso «Tu teléfono»: si falta, se escribe aquí; si está, se confirma viéndolo
 * completo. El asistente reconoce a cada persona por este número. Quien entra
 * a su cuenta con el teléfono no lo cambia aquí: se quedaría afuera.
 */
@Component({
  selector: 'app-guide-phone-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, PhoneInputComponent, WhatsappIconComponent],
  templateUrl: './guide-phone-step.html',
  styleUrl: './guide-phone-step.scss',
})
export class GuidePhoneStepComponent {
  private readonly auth = inject(AuthService);
  private readonly patients = inject(PatientsService);
  private readonly doctors = inject(DoctorProfileService);

  readonly role = input.required<GuideRole>();
  /** El número quedó confirmado o guardado: sigue el próximo paso. */
  readonly done = output<void>();

  private readonly user = this.auth.currentUser;
  private readonly editing = signal(false);

  /** El de su ficha o, si todavía no tiene, aquel con el que entra a su cuenta. */
  private readonly phone = computed(() => this.user()?.phone ?? this.user()?.loginPhone ?? null);
  protected readonly number = computed(() => formatPhone(this.phone()));
  protected readonly isPatient = computed(() => this.role() === 'patient');
  protected readonly place = computed(() => GUIDE_PLACE[this.role()]);
  /** Entra con este número: lo cambia la clínica o el administrador. */
  protected readonly isLogin = computed(() => !!this.user()?.loginPhone);

  protected readonly view = computed<PhoneView>(() => {
    if (this.editing() || !this.phone()) {
      return 'ask';
    }
    return this.user()?.phoneShared ? 'shared' : 'confirm';
  });

  protected readonly clinicHref = computed(() => contactChangeHref(this.user()?.displayName, 'mi número de teléfono'));

  protected readonly draft = signal('');
  private readonly draftValid = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  protected change(): void {
    this.draft.set(this.phone() ?? '');
    this.draftValid.set(true);
    this.error.set(null);
    this.editing.set(true);
  }

  protected cancel(): void {
    this.error.set(null);
    this.editing.set(false);
  }

  protected onChanged(event: { e164: string; valid: boolean }): void {
    this.draft.set(event.e164);
    this.draftValid.set(event.valid);
    this.error.set(null);
  }

  protected async confirm(): Promise<void> {
    const phone = this.phone();
    if (phone && phone !== this.user()?.phone) {
      await this.persist(phone);
    } else {
      this.done.emit();
    }
  }

  protected async save(): Promise<void> {
    if (isBareCallingCode(this.draft())) {
      this.error.set('Escribe tu número.');
    } else if (this.draftValid()) {
      await this.persist(this.draft());
    } else {
      this.error.set('Revisa el número: no está completo.');
    }
  }

  private async persist(phone: string): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const saved = await firstValueFrom<{ phone: string | null }>(
        this.isPatient() ? this.patients.updateMyContact({ phone }) : this.doctors.updateMine({ phone }),
      );
      this.auth.setPhone(saved.phone);
      this.editing.set(false);
      this.done.emit();
    } catch (err) {
      this.error.set(apiMessage(err) ?? 'No pudimos guardar tu número. Intenta de nuevo.');
    } finally {
      this.saving.set(false);
    }
  }
}
