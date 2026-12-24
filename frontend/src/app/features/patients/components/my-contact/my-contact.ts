import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientsService } from '../../services/patients.service';
import type { Patient } from '../../models/patient.model';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { isValidEmail, normalizeEmail } from '../../../../shared/validation/email.validator';
import { ToastService } from '../../../../shared/services/toast.service';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { formatPhone } from '../../../../shared/validation/phone.validator';
import { contactChangeHref } from '../../../appointments/utils/patient-whatsapp';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';

/**
 * "Tus datos de contacto" en Mis datos: el paciente corrige su teléfono o su
 * correo. El dato con el que entra a su cuenta se muestra pero no se edita
 * aquí (si se equivoca, se queda afuera): para ese, WhatsApp a la clínica.
 */
@Component({
  selector: 'app-my-contact',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhoneInputComponent, WhatsappIconComponent],
  templateUrl: './my-contact.html',
  styleUrl: './my-contact.scss',
})
export class MyContactComponent {
  private readonly patientsService = inject(PatientsService);
  private readonly toasts = inject(ToastService);
  private readonly auth = inject(AuthService);
  private readonly user = this.auth.currentUser;

  readonly patient = input.required<Patient>();

  /** Con qué entra: el correo de su cuenta (Google o correo y contraseña) o, si no tiene, el teléfono. */
  protected readonly loginByEmail = computed(() => !!this.user()?.email?.trim());

  protected readonly phone = signal('');
  protected readonly phoneText = computed(() => formatPhone(this.phone()));
  protected readonly phoneValid = signal(true);
  protected readonly email = signal('');
  protected readonly emailError = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly error = signal<string | null>(null);

  /** Lo guardado: para saber si hay algo que guardar. */
  private readonly saved = signal({ phone: '', email: '' });

  protected readonly changed = computed(() => {
    const saved = this.saved();
    return (
      this.phone() !== saved.phone || (!this.loginByEmail() && normalizeEmail(this.email()) !== saved.email)
    );
  });

  protected readonly emailChangeHref = computed(() =>
    contactChangeHref(this.user()?.displayName, 'el correo con el que entro a mi cuenta'),
  );
  protected readonly phoneChangeHref = computed(() =>
    contactChangeHref(this.user()?.displayName, 'el teléfono con el que entro a mi cuenta'),
  );

  constructor() {
    effect(() => {
      const p = this.patient();
      untracked(() => {
        const phone = p.phone ?? '';
        const email = p.email ?? '';
        // Entra con un teléfono que su ficha todavía no tiene: queda listo para guardar.
        this.phone.set(phone || (this.user()?.loginPhone ?? ''));
        this.email.set(email);
        this.saved.set({ phone, email: normalizeEmail(email) });
      });
    });
  }

  protected onPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.phone.set(event.e164);
    this.phoneValid.set(event.valid);
    this.error.set(null);
  }

  protected onEmailInput(value: string): void {
    this.email.set(value);
    this.emailError.set(null);
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    if (this.saving() || !this.changed()) {
      return;
    }
    const email = normalizeEmail(this.email());
    if (!this.loginByEmail() && email && !isValidEmail(email)) {
      this.emailError.set('Revisa el correo: falta algo, como la @ o el dominio (ej. ana@gmail.com).');
      return;
    }
    if (this.loginByEmail() && !this.phoneValid()) {
      this.error.set('Revisa el teléfono: el número no está completo.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    try {
      const updated = await firstValueFrom(
        this.patientsService.updateMyContact(
          this.loginByEmail()
            ? { phone: this.phone() }
            : {
                email: email || undefined,
                phone: this.phone() === this.saved().phone ? undefined : this.phone(),
              },
        ),
      );
      const phone = updated.phone ?? '';
      const savedEmail = updated.email ?? email;
      this.saved.set({ phone, email: normalizeEmail(savedEmail) });
      this.phone.set(phone);
      this.email.set(savedEmail);
      this.auth.setPhone(updated.phone);
      this.toasts.show('Tus datos quedaron guardados.');
    } catch (err) {
      this.error.set(apiMessage(err) ?? 'No pudimos guardar tus datos. Intenta de nuevo.');
    } finally {
      this.saving.set(false);
    }
  }
}
