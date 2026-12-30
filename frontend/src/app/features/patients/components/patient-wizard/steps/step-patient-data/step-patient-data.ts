import {
  Component,
  ChangeDetectionStrategy,
  input,
  output,
  signal,
  effect,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PhoneInputComponent } from '../../../../../../shared/ui/phone-input/phone-input';
import { field, allValid, touchAll, type Field } from '../../../../../../shared/validation/field';
import {
  normalizeFullName,
  validatePersonName,
  PERSON_NAME_MAX_LENGTH,
} from '../../../../../../shared/validation/full-name.validator';
import {
  normalizeDni,
  isValidDni,
  documentNumberLabel,
  dniFormatMessage,
  DNI_MAX_LENGTH,
} from '../../../../../../shared/validation/dni.validator';
import { requiredPersonNameError } from '../../../../../../shared/validation/person-name-error';
import { normalizeEmail, isValidEmail } from '../../../../../../shared/validation/email.validator';
import { normalizeText, optionalTextError } from '../../../../../../shared/validation/text.validator';
import { isNotFutureDate, isAgeWithin, isNotBefore } from '../../../../../../shared/validation/date.validator';
import type { Patient, PatientFieldOptions } from '../../../../models/patient.model';
import { EMPTY_FIELD_OPTIONS } from '../../../../models/patient.model';
import type { PatientPrefill } from '../../../../models/patient-prefill';
import { SuggestInputComponent } from '../../../../../../shared/ui/suggest-input/suggest-input';
import type { CreatePatientRequest } from '../../../../models/patient.request';
import { DOCUMENT_TYPES } from '../../../../../../shared/validation/clinical-options';

// Mínimo general de texto libre del wizard — una sola letra o un solo
// número no alcanzan como respuesta real en ningún campo.
const MIN_TEXT_LENGTH = 3;

function optionalPersonNameError(value: string, label: string): string | null {
  if (!value.trim()) return null;
  const err = validatePersonName(value);
  if (err === 'invalid-chars') return `${label} solo puede tener letras.`;
  if (err === 'too-long') return `${label} no puede superar los ${PERSON_NAME_MAX_LENGTH} caracteres.`;
  if (normalizeFullName(value).length < MIN_TEXT_LENGTH) {
    return `${label} tiene que tener al menos ${MIN_TEXT_LENGTH} caracteres.`;
  }
  return null;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function birthDateError(value: string): string | null {
  if (!value) return 'La fecha de nacimiento es obligatoria.';
  if (!isNotFutureDate(value)) return 'La fecha no puede ser futura.';
  if (!isAgeWithin(value, 0, 120)) return 'La edad tiene que estar entre 0 y 120 años.';
  return null;
}

/**
 * El documento es opcional, pero va completo: con el tipo elegido falta el
 * número. Mensajes con ese tipo (CI, NIT, pasaporte), nunca "DNI" (CLI-177).
 */
function dniFieldError(value: string, documentType: string): string | null {
  if (!value.trim()) return documentType ? `Falta ${lowerFirst(documentNumberLabel(documentType))}.` : null;
  if (!isValidDni(value)) return dniFormatMessage(documentType);
  return null;
}

// Texto libre OBLIGATORIO del wizard (lugar de nacimiento, ocupación,
// dirección, parentesco del contacto de emergencia) — mismo trío de reglas
// que optionalTextError, pero exige presencia y respeta MIN_TEXT_LENGTH.
function requiredTextFieldError(value: string, maxLength: number, label: string, minLength = MIN_TEXT_LENGTH): string | null {
  const trimmed = value.trim();
  if (!trimmed) return `${label} es obligatorio.`;
  return optionalTextError(value, maxLength, minLength);
}

/** "" (todavía no cambió) o "+591" (nada más que el indicativo, sin dígitos
 * nacionales) = el doctor no tipeó ningún número — el campo es opcional. */
function isBareCallingCode(e164: string): boolean {
  return e164 === '' || /^\+\d{1,3}$/.test(e164);
}

@Component({
  selector: 'app-step-patient-data',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, PhoneInputComponent, SuggestInputComponent],
  templateUrl: './step-patient-data.html',
  styleUrl: './step-patient-data.scss',
})
export class StepPatientDataComponent {
  readonly loading = input(false);
  /** Paciente existente cuando el wizard se abre sobre una ficha ya creada
   * ("Registrar diagnóstico" en step 1) — precarga los campos en vez de
   * obligar a retipear nombre/apellido/fecha de nacimiento. */
  readonly existingPatient = input<Patient | null>(null);
  /** Paciente nuevo: lo que se anotó de la persona al darle hora. */
  readonly prefill = input<PatientPrefill | null>(null);
  /** Lugares de nacimiento, zonas y ciudades ya usados, para sugerirlos (CLI-178). */
  readonly fieldOptions = input<PatientFieldOptions>(EMPTY_FIELD_OPTIONS);
  readonly submitStep = output<Omit<CreatePatientRequest, 'userId'>>();
  /** Cambió algo sin escribir en un campo (el país de un teléfono se elige con un toque). */
  readonly edited = output<void>();

  protected readonly personNameMaxLength = PERSON_NAME_MAX_LENGTH;
  protected readonly dniMaxLength = DNI_MAX_LENGTH;
  protected readonly documentTypes = DOCUMENT_TYPES;

  protected readonly firstName = field<string>('', (v: string) => requiredPersonNameError(v, 'El nombre'));
  protected readonly lastNamePaternal = field<string>('', (v: string) =>
    requiredPersonNameError(v, 'El apellido paterno'),
  );
  protected readonly lastNameMaternal = field<string>('', (v: string) =>
    optionalPersonNameError(v, 'El apellido materno'),
  );
  protected readonly birthDate = field<string>('', birthDateError);
  protected readonly birthPlace = field<string>('', (v: string) =>
    requiredTextFieldError(v, 150, 'El lugar de nacimiento'),
  );
  protected readonly sex = field<string>('', (v: string) => (v ? null : 'El sexo es obligatorio.'));
  protected readonly occupation = field<string>('', (v: string) => requiredTextFieldError(v, 150, 'La ocupación'));
  protected readonly documentType: Field<string> = field<string>('', (v: string) =>
    v || !this.dni.value().trim() ? null : 'Elige el tipo de documento.',
  );
  // La extensión de la CI va dentro del número con guion (CLI-177): 1234567-LP.
  protected readonly dni: Field<string> = field<string>('', (v: string) => dniFieldError(v, this.documentType.value()));
  protected readonly address = field<string>('', (v: string) => requiredTextFieldError(v, 300, 'La dirección'));
  // Mínimo 2, igual que la API (CLI-178).
  protected readonly zona = field<string>('', (v: string) => requiredTextFieldError(v, 100, 'La zona', 2));
  protected readonly ciudad = field<string>('', (v: string) => requiredTextFieldError(v, 100, 'La ciudad', 2));
  protected readonly emergencyContactFirstName = field<string>('', (v: string) =>
    requiredPersonNameError(v, 'El nombre del contacto'),
  );
  protected readonly emergencyContactLastName = field<string>('', (v: string) =>
    requiredPersonNameError(v, 'El apellido del contacto'),
  );
  protected readonly emergencyContactRelationship = field<string>('', (v: string) =>
    requiredTextFieldError(v, 100, 'El parentesco'),
  );
  protected readonly consultationReason = field<string>('', (v: string) => optionalTextError(v, 1000, MIN_TEXT_LENGTH));
  protected readonly lastDentistVisit = field<string>('', (v: string) => {
    if (!v) return null;
    if (!isNotFutureDate(v)) return 'La fecha no puede ser futura.';
    if (!isNotBefore(v, this.birthDate.value())) return 'No puede ser anterior a la fecha de nacimiento.';
    return null;
  });
  protected readonly lastVisitTreatment = field<string>('', (v: string) => optionalTextError(v, 500, MIN_TEXT_LENGTH));
  protected readonly familyHistory = field<string>('', (v: string) => optionalTextError(v, 1000, MIN_TEXT_LENGTH));

  // app-phone-input maneja su propio error visual (touched interno) — acá solo
  // necesitamos saber si lo que emitió bloquea el envío. El teléfono del
  // PACIENTE sigue opcional (vacío está bien, a medio tipear no); el del
  // CONTACTO DE EMERGENCIA es obligatorio (vacío también bloquea).
  protected readonly phoneE164 = signal('');
  protected readonly phoneOk = signal(true);
  protected readonly emergencyContactPhoneE164 = signal('');
  protected readonly emergencyContactPhoneOk = signal(false);

  // Ni el teléfono ni el correo son obligatorios: un número es de una sola
  // persona, así que un niño va sin el suyo y se llama a su contacto de
  // emergencia, que sí es obligatorio.
  protected readonly email = field<string>('', (v: string) =>
    !v.trim() || isValidEmail(v) ? null : 'El correo electrónico no es válido.',
  );

  protected readonly formError = signal<string | null>(null);
  // <app-phone-input> no expone markTouched() — este campo no puede sumarse
  // al patrón field()/touchAll(), así que usamos un signal aparte para saber
  // si ya se intentó enviar y recién ahí mostrar su error obligatorio.
  protected readonly submitted = signal(false);

  private readonly fields = [
    this.firstName,
    this.lastNamePaternal,
    this.lastNameMaternal,
    this.birthDate,
    this.birthPlace,
    this.sex,
    this.occupation,
    this.documentType,
    this.dni,
    this.email,
    this.address,
    this.zona,
    this.ciudad,
    this.emergencyContactFirstName,
    this.emergencyContactLastName,
    this.emergencyContactRelationship,
    this.consultationReason,
    this.lastDentistVisit,
    this.lastVisitTreatment,
    this.familyHistory,
  ];

  private patientLoaded = false;

  constructor() {
    effect(
      () => {
        const patient = this.existingPatient();
        if (this.patientLoaded || !patient) {
          return;
        }
        this.patientLoaded = true;
        this.firstName.reset(patient.firstName);
        this.lastNamePaternal.reset(patient.lastNamePaternal);
        this.lastNameMaternal.reset(patient.lastNameMaternal ?? '');
        this.birthDate.reset(patient.birthDate ? patient.birthDate.slice(0, 10) : '');
        this.birthPlace.reset(patient.birthPlace ?? '');
        this.sex.reset(patient.sex ?? '');
        this.occupation.reset(patient.occupation ?? '');
        this.documentType.reset(patient.documentType ?? '');
        this.dni.reset(patient.dni ?? '');
        this.address.reset(patient.address ?? '');
        this.zona.reset(patient.zona ?? '');
        this.ciudad.reset(patient.ciudad ?? '');
        this.emergencyContactFirstName.reset(patient.emergencyContactFirstName ?? '');
        this.emergencyContactLastName.reset(patient.emergencyContactLastName ?? '');
        this.emergencyContactRelationship.reset(patient.emergencyContactRelationship ?? '');
        this.consultationReason.reset(patient.consultationReason ?? '');
        this.lastDentistVisit.reset(patient.lastDentistVisit ? patient.lastDentistVisit.slice(0, 10) : '');
        this.lastVisitTreatment.reset(patient.lastVisitTreatment ?? '');
        this.familyHistory.reset(patient.familyHistory ?? '');
        this.phoneE164.set(patient.phone ?? '');
        this.email.reset(patient.email ?? '');
        this.emergencyContactPhoneE164.set(patient.emergencyContactPhone ?? '');
        // <app-phone-input> no re-emite `changed` cuando su `[value]` cambia
        // por prefill externo (solo al tipear) — sin esto, un paciente con
        // teléfono de emergencia ya guardado (y válido, porque el backend lo
        // validó al crearlo) quedaría bloqueado en el submit hasta que el
        // doctor re-toque el campo sin necesidad.
        this.emergencyContactPhoneOk.set(!!patient.emergencyContactPhone);
      },
      { allowSignalWrites: true },
    );
    effect(
      () => {
        const prefill = this.prefill();
        if (this.patientLoaded || !prefill) {
          return;
        }
        this.patientLoaded = true;
        this.firstName.reset(prefill.firstName);
        this.lastNamePaternal.reset(prefill.lastNamePaternal);
        this.phoneE164.set(prefill.phone);
        this.emergencyContactPhoneE164.set(prefill.emergencyContactPhone);
        this.emergencyContactPhoneOk.set(prefill.emergencyContactPhone !== '');
      },
      { allowSignalWrites: true },
    );
  }

  /** El documento completo; vacío en una ficha que lo tenía: null, para quitarlo. */
  private documentToSave(): Pick<CreatePatientRequest, 'documentType' | 'dni'> {
    const dni = normalizeDni(this.dni.value());
    if (dni) {
      return { documentType: this.documentType.value(), dni };
    }
    return this.existingPatient()?.dni ? { documentType: null, dni: null } : {};
  }

  /** «Sin documento» quita también el número: dejarlo escrito diría lo contrario. */
  protected onDocumentTypeChange(value: string): void {
    this.documentType.set(value);
    if (!value) {
      this.dni.reset('');
    }
  }

  /** Vacío en una ficha que tenía teléfono: null, para quitarlo. */
  private phoneToSave(): string | null | undefined {
    if (!isBareCallingCode(this.phoneE164())) {
      return this.phoneE164();
    }
    return this.existingPatient()?.phone ? null : undefined;
  }

  /**
   * Al salir de un campo de texto corto lo deja como se va a guardar (CLI-183):
   * mayúscula inicial por palabra y un solo espacio entre palabras. Al salir y
   * no al tipear, para no mover el cursor mientras se escribe.
   */
  protected tidy(target: Field<string>): void {
    const value = target.value();
    if (value.trim()) {
      target.set(normalizeFullName(value));
    }
  }

  protected onPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.phoneE164.set(event.e164);
    this.phoneOk.set(event.valid || isBareCallingCode(event.e164));
    this.edited.emit();
  }

  // A diferencia de phoneOk, acá isBareCallingCode NO cuenta como válido —
  // el teléfono del contacto de emergencia es obligatorio, así que vacío
  // bloquea el envío en vez de tratarse como "no vino nada, es opcional".
  protected onEmergencyContactPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.emergencyContactPhoneE164.set(event.e164);
    this.emergencyContactPhoneOk.set(event.valid);
    this.edited.emit();
  }

  protected isCi(): boolean {
    return this.documentType.value() === 'ci';
  }

  protected onSubmit(): void {
    const fields = this.fields;
    touchAll(...fields);
    this.submitted.set(true);
    if (!allValid(...fields) || !this.phoneOk() || !this.emergencyContactPhoneOk()) {
      this.formError.set('Revisa los campos marcados en rojo.');
      return;
    }
    this.formError.set(null);
    this.submitStep.emit({
      firstName: normalizeFullName(this.firstName.value()),
      lastNamePaternal: normalizeFullName(this.lastNamePaternal.value()),
      lastNameMaternal: this.lastNameMaternal.value().trim()
        ? normalizeFullName(this.lastNameMaternal.value())
        : undefined,
      birthDate: this.birthDate.value(),
      birthPlace: normalizeFullName(this.birthPlace.value()),
      sex: this.sex.value(),
      occupation: normalizeFullName(this.occupation.value()),
      address: normalizeFullName(this.address.value()),
      zona: normalizeFullName(this.zona.value()),
      ciudad: normalizeFullName(this.ciudad.value()),
      phone: this.phoneToSave(),
      email: normalizeEmail(this.email.value()) || undefined,
      ...this.documentToSave(),
      emergencyContactFirstName: normalizeFullName(this.emergencyContactFirstName.value()),
      emergencyContactLastName: normalizeFullName(this.emergencyContactLastName.value()),
      emergencyContactPhone: this.emergencyContactPhoneE164(),
      emergencyContactRelationship: normalizeFullName(this.emergencyContactRelationship.value()),
      consultationReason: normalizeText(this.consultationReason.value()) || undefined,
      lastDentistVisit: this.lastDentistVisit.value() || undefined,
      lastVisitTreatment: normalizeText(this.lastVisitTreatment.value()) || undefined,
      familyHistory: normalizeText(this.familyHistory.value()) || undefined,
    });
  }
}
