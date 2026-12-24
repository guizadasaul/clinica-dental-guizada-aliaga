import { computed, signal } from '@angular/core';
import { allValid, field, touchAll } from '../../../../shared/validation/field';
import { emailFormatError, normalizeEmail } from '../../../../shared/validation/email.validator';
import { normalizeFullName, personNameError } from '../../../../shared/validation/full-name.validator';
import { isBareCallingCode } from '../../../../shared/validation/phone.validator';
import { optionalTextError } from '../../../../shared/validation/text.validator';
import type { CreateDoctorRequest } from '../../models/admin-doctor.request';

export type DoctorTitle = 'Dr.' | 'Dra.';

const SPECIALTY_MAX_LENGTH = 150;

/**
 * Lo escrito en «Nuevo doctor». Vive en la pantalla de Doctores, no en el
 * formulario: si se sale con Atrás y se vuelve, sigue ahí.
 */
export class DoctorDraft {
  readonly firstName = field<string>('', (v) => personNameError(v, 'El nombre', true));
  readonly lastNamePaternal = field<string>('', (v) => personNameError(v, 'El apellido paterno', true));
  readonly lastNameMaternal = field<string>('', (v) => personNameError(v, 'El apellido materno'));
  readonly title = signal<DoctorTitle | null>(null);
  readonly email = field<string>('', emailFormatError);
  readonly phone = signal('');
  readonly phoneOk = signal(true);
  readonly specialty = field<string>('', (v) => optionalTextError(v, SPECIALTY_MAX_LENGTH));
  /** Se intentó crear: recién ahí se marcan el título y el contacto que faltan. */
  readonly attempted = signal(false);

  /** Alcanza con un contacto: la invitación sale por correo o por WhatsApp. */
  readonly contactMissing = computed(() => !this.email.value().trim() && isBareCallingCode(this.phone()));

  /** "Dra. Ana Pérez": como lo van a ver los pacientes. Se arma solo; se cambia en su ficha. */
  readonly publicName = computed(() => {
    const name = [this.firstName.value(), this.lastNamePaternal.value()]
      .map(normalizeFullName)
      .filter(Boolean)
      .join(' ');
    return this.title() && name ? `${this.title()} ${name}` : '';
  });

  readonly dirty = computed(
    () =>
      this.texts().some((text) => text.value().trim() !== '') ||
      this.title() !== null ||
      !isBareCallingCode(this.phone()),
  );

  /** Marca lo que falta y dice si se puede crear. */
  check(): boolean {
    this.attempted.set(true);
    touchAll(...this.texts());
    return allValid(...this.texts()) && this.title() !== null && this.phoneOk() && !this.contactMissing();
  }

  toRequest(): CreateDoctorRequest {
    return {
      displayName: this.publicName(),
      firstName: normalizeFullName(this.firstName.value()),
      lastNamePaternal: normalizeFullName(this.lastNamePaternal.value()),
      lastNameMaternal: normalizeFullName(this.lastNameMaternal.value()) || undefined,
      email: normalizeEmail(this.email.value()) || undefined,
      phone: isBareCallingCode(this.phone()) ? undefined : this.phone(),
      specialty: normalizeFullName(this.specialty.value()) || undefined,
      // El horario se carga después, en su ficha, o lo carga el doctor al entrar.
      scheduleBlocks: [],
    };
  }

  reset(): void {
    for (const text of this.texts()) {
      text.reset('');
    }
    this.title.set(null);
    this.phone.set('');
    this.phoneOk.set(true);
    this.attempted.set(false);
  }

  private texts() {
    return [this.firstName, this.lastNamePaternal, this.lastNameMaternal, this.email, this.specialty];
  }
}
