import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { allValid, field, touchAll, type Field } from '../../../../shared/validation/field';
import { normalizeFullName, PERSON_NAME_MAX_LENGTH } from '../../../../shared/validation/full-name.validator';
import { requiredPersonNameError } from '../../../../shared/validation/person-name-error';
import type { PatientWithUser } from '../../../patients/models/patient.model';
import { recordName } from '../../../patients/models/patient-name';
import { findPatientByPhone } from '../../../patients/models/patient-prefill';
import type { AppointmentGuest } from '../../models/appointment.request';

/**
 * Lo mínimo para darle hora a alguien que todavía no tiene ficha: nombre,
 * apellido y teléfono. Si el teléfono ya es de un paciente lo dice y ofrece
 * usar su ficha, sin obligar: puede ser una mamá que pide hora para su hijo.
 */
@Component({
  selector: 'app-guest-patient-fields',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PhoneInputComponent],
  templateUrl: './guest-patient-fields.html',
  styleUrl: './guest-patient-fields.scss',
})
export class GuestPatientFieldsComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly patients = input<readonly PatientWithUser[]>([]);
  /** Agendar con la ficha del paciente que ya tiene ese teléfono (su id). */
  readonly useRecord = output<string>();

  protected readonly nameMaxLength = PERSON_NAME_MAX_LENGTH;
  protected readonly firstName = field('', (v: string) => requiredPersonNameError(v, 'El nombre'));
  protected readonly lastName = field('', (v: string) => requiredPersonNameError(v, 'El apellido'));
  protected readonly phone = signal('');
  protected readonly phoneValid = signal(false);
  /** <app-phone-input> avisa solo de un número mal escrito; que falte se dice al querer guardar. */
  private readonly submitted = signal(false);
  protected readonly phoneMissing = computed(() => this.submitted() && !this.phoneValid());

  protected readonly owner = computed(() => {
    const record = this.phoneValid() ? findPatientByPhone(this.patients(), this.phone()) : null;
    return record?.patient ? { id: record.patient.id, name: recordName(record) } : null;
  });

  /** Lo escrito hasta ahora, aunque falte algo; un teléfono a medias no cuenta. */
  draft(): AppointmentGuest {
    return {
      firstName: normalizeFullName(this.firstName.value()),
      lastNamePaternal: normalizeFullName(this.lastName.value()),
      phone: this.phoneValid() ? this.phone() : '',
    };
  }

  /** Los datos listos para guardar, o null: marca lo que falta y lleva el foco al primero. */
  submit(): AppointmentGuest | null {
    touchAll(this.firstName, this.lastName);
    this.submitted.set(true);
    if (allValid(this.firstName, this.lastName) && this.phoneValid()) {
      return this.draft();
    }
    this.focusFirstInvalid();
    return null;
  }

  protected onInput(target: Field<string>, event: Event): void {
    target.set((event.target as HTMLInputElement).value);
  }

  /** Al salir queda como se va a guardar: mayúscula inicial y un solo espacio. */
  protected onBlur(target: Field<string>): void {
    if (target.value().trim()) {
      target.set(normalizeFullName(target.value()));
      target.markTouched();
    }
  }

  protected onPhone(event: { e164: string; valid: boolean }): void {
    this.phone.set(event.e164);
    this.phoneValid.set(event.valid);
  }

  private focusFirstInvalid(): void {
    let selector = 'app-phone-input input';
    if (this.firstName.error()) {
      selector = '#guest-first-name';
    } else if (this.lastName.error()) {
      selector = '#guest-last-name';
    }
    this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
  }
}
