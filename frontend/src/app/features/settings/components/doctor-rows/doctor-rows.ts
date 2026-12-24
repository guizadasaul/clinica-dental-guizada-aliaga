import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { firstValueFrom, type Observable } from 'rxjs';
import type { DoctorProfile, EditableDoctor, UpdateDoctorRowsRequest } from '../../models/doctor-profile.model';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { ColorPickerComponent } from '../../../../shared/ui/color-picker/color-picker';
import { ScheduleEditorComponent } from '../../../../shared/ui/schedule-editor/schedule-editor';
import { doctorColorName } from '../../../../shared/constants/doctor-colors';
import { allValid, field, touchAll, type Field } from '../../../../shared/validation/field';
import { emailFormatError, normalizeEmail } from '../../../../shared/validation/email.validator';
import { normalizeFullName, personNameError } from '../../../../shared/validation/full-name.validator';
import { formatPhone, isBareCallingCode } from '../../../../shared/validation/phone.validator';
import {
  normalizeText,
  optionalTextError,
  requiredTextError,
} from '../../../../shared/validation/text.validator';
import {
  scheduleError,
  summarizeSchedule,
  type ScheduleBlock,
} from '../../../../shared/utils/schedule-blocks.util';
import { undecidedTitleError } from '../../../../shared/validation/public-name.validator';
import {
  REGISTERED_EMAIL_HINT,
  ROWS_COPY,
  ROW_LABEL,
  TEXT_ROWS,
  type DoctorRowsVoice,
  type RowId,
  type SingleTextRowId,
  type TextRow,
} from './doctor-rows.copy';

const DISPLAY_NAME_MAX_LENGTH = 200;
const SPECIALTY_MAX_LENGTH = 150;
const BIO_MAX_LENGTH = 2000;
const MIN_NAME_LENGTH = 3;

/** Las filas que son uno o más campos de texto. */
type TextRowId = SingleTextRowId | 'names';
type TextKey =
  | 'displayName'
  | 'specialty'
  | 'firstName'
  | 'lastNamePaternal'
  | 'lastNameMaternal'
  | 'bio'
  | 'email'
  | 'photoUrl'
  | 'displayOrder';

/** Un campo de texto de una fila: su borrador y cómo queda al guardarlo. */
interface TextDraft {
  readonly key: TextKey;
  readonly field: Field<string>;
  readonly clean: (value: string) => string;
}

/** Dónde va el foco al abrir cada fila: el primer selector que exista. */
const FIRST_FIELD: Partial<Record<RowId, readonly string[]>> = {
  names: ['#firstName'],
  phone: ['.phone-input__national'],
  color: ['.color-picker__swatch--active', '.color-picker__swatch'],
  schedule: ['.schedule__row select', '.schedule__add'],
};

const PENDING_ROW_MESSAGE = 'Guarda o cancela este cambio antes de cambiar otro dato.';
const SAVE_FAILED_MESSAGE =
  'No pudimos guardar el cambio. Lo que escribiste sigue aquí; inténtalo de nuevo.';
const BOOKABLE_FAILED_MESSAGE = 'No pudimos guardar el cambio. Inténtalo de nuevo.';
const INVALID_PHONE_MESSAGE = 'Revisa el número: no parece un teléfono válido.';
const PHONE_REQUIRED_MESSAGE = 'El teléfono no se puede dejar vacío. Escribe el nuevo o cancela.';

/** Qué se dice al vaciar un dato ya cargado: la API lo tomaría como «sin cambios». */
const CLEAR_MESSAGE: Partial<Record<TextKey, string>> = {
  specialty: 'La especialidad no se puede dejar vacía. Escribe otra o cancela.',
  bio: 'La presentación no se puede dejar vacía. Escribe otra o cancela.',
  firstName: 'El nombre no se puede dejar vacío. Escribe otro o cancela.',
  lastNamePaternal: 'El apellido paterno no se puede dejar vacío. Escribe otro o cancela.',
  lastNameMaternal: 'El apellido materno no se puede dejar vacío. Escribe otro o cancela.',
  email: 'El correo no se puede dejar vacío. Escribe otro o cancela.',
  photoUrl: 'La foto no se puede dejar vacía. Pega otra dirección o cancela.',
  displayOrder: 'El lugar en la lista no se puede dejar vacío. Escribe otro o cancela.',
};

function isWebAddress(value: string): boolean {
  // Con try y no `URL.canParse`: Safari 16 no lo tiene.
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && url.hostname.includes('.');
  } catch {
    return false;
  }
}

function photoError(value: string): string | null {
  return value.trim() && !isWebAddress(value.trim())
    ? 'Pega la dirección completa de la foto; empieza con "https://".'
    : null;
}

function orderError(value: string): string | null {
  return value.trim() && !/^\d{1,4}$/.test(value.trim()) ? 'Escribe solo el número, por ejemplo 1.' : null;
}

/** `message` del cuerpo de un HttpErrorResponse (string o string[] de class-validator), o null. */
function backendMessage(err: unknown): string | null {
  const message = (err as { error?: { message?: unknown } } | null)?.error?.message;
  if (typeof message === 'string' && message.trim()) {
    return message;
  }
  if (Array.isArray(message)) {
    const lines = message.filter((m): m is string => typeof m === 'string' && m.trim() !== '');
    return lines.length > 0 ? lines.join(' ') : null;
  }
  return null;
}

function plainBlocks(blocks: readonly ScheduleBlock[]): ScheduleBlock[] {
  return blocks.map((b) => ({ weekday: b.weekday, start: b.start, end: b.end }));
}

function sameBlocks(a: readonly ScheduleBlock[], b: readonly ScheduleBlock[]): boolean {
  return JSON.stringify(plainBlocks(a)) === JSON.stringify(plainBlocks(b));
}

/**
 * Los datos de un doctor en filas: cómo lo ven los pacientes, sus datos y su
 * agenda. Cada fila se edita en el lugar, de a una por vez, con su «Guardar» y
 * su «Cancelar»; al guardar se manda solo el campo de esa fila y el error de la
 * API queda en la fila.
 *
 * La misma pieza para «Mi perfil» (`voice="self"`) y para la ficha del doctor
 * en el panel del administrador (`voice="admin"`), que además cambia el correo,
 * la foto, el lugar en la lista y si aparece en la web para reservar.
 */
@Component({
  selector: 'app-doctor-rows',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, PhoneInputComponent, ColorPickerComponent, ScheduleEditorComponent],
  templateUrl: './doctor-rows.html',
  styleUrl: './doctor-rows.scss',
})
export class DoctorRowsComponent {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** Lo guardado: lo que muestran las filas cerradas. */
  readonly profile = input.required<EditableDoctor>();
  /** Cómo se guarda: recibe solo lo que cambió y devuelve el doctor actualizado. */
  readonly persist = input.required<(changes: UpdateDoctorRowsRequest) => Observable<DoctorProfile>>();
  readonly voice = input<DoctorRowsVoice>('self');
  /** Un doctor dado de baja: se lee, no se edita. */
  readonly readOnly = input(false);
  /** El doctor como quedó, después de guardar una fila. */
  readonly saved = output<DoctorProfile>();

  protected readonly copy = computed(() => ROWS_COPY[this.voice()]);
  protected readonly isAdmin = computed(() => this.voice() === 'admin');
  protected readonly textRows = TEXT_ROWS;
  protected readonly labels = ROW_LABEL;

  /** La fila abierta; solo una a la vez. */
  protected readonly editing = signal<RowId | null>(null);
  protected readonly saving = signal(false);
  /** Lo que salió mal en la fila abierta (lo dice la API, o una validación de la fila). */
  protected readonly rowError = signal<string | null>(null);
  /** Lo que salió mal al mostrar u ocultar al doctor en la web: esa fila no se abre. */
  protected readonly bookableError = signal<string | null>(null);
  /** La última fila guardada: lleva la marca «Guardado» hasta que se abra otra. */
  protected readonly savedRow = signal<RowId | null>(null);
  /** Lo mismo, dicho a los lectores de pantalla. */
  protected readonly announcement = signal('');

  // ── Borradores de la fila abierta ─────────────────────────────────────────
  protected readonly displayName = field<string>(
    '',
    (v: string) =>
      requiredTextError(v, DISPLAY_NAME_MAX_LENGTH, { minLength: MIN_NAME_LENGTH }) ??
      undecidedTitleError(v),
  );
  protected readonly firstName = this.optionalField('firstName', (v) => personNameError(v, 'El nombre'));
  protected readonly lastNamePaternal = this.optionalField('lastNamePaternal', (v) =>
    personNameError(v, 'El apellido paterno'),
  );
  protected readonly lastNameMaternal = this.optionalField('lastNameMaternal', (v) =>
    personNameError(v, 'El apellido materno'),
  );
  protected readonly nameFields = [
    { id: 'firstName', label: 'Nombre', autocomplete: 'given-name', field: this.firstName },
    { id: 'lastNamePaternal', label: 'Apellido paterno', autocomplete: 'family-name', field: this.lastNamePaternal },
    { id: 'lastNameMaternal', label: 'Apellido materno', autocomplete: 'off', field: this.lastNameMaternal },
  ];

  /** El borrador de cada fila de un solo campo de texto. */
  protected readonly drafts: Record<SingleTextRowId, Field<string>> = {
    displayName: this.displayName,
    specialty: this.optionalField('specialty', (v) => optionalTextError(v, SPECIALTY_MAX_LENGTH, MIN_NAME_LENGTH)),
    bio: this.optionalField('bio', (v) => optionalTextError(v, BIO_MAX_LENGTH, MIN_NAME_LENGTH)),
    email: this.optionalField('email', emailFormatError),
    photoUrl: this.optionalField('photoUrl', photoError),
    displayOrder: this.optionalField('displayOrder', orderError),
  };

  protected readonly phoneE164 = signal('');
  private readonly phoneOk = signal(true);
  protected readonly color = signal('#2563eb');
  protected readonly schedule = signal<ScheduleBlock[]>([]);
  private readonly scheduleProblem = computed(() => scheduleError(this.schedule()));

  private readonly textDrafts: Record<TextRowId, readonly TextDraft[]> = {
    displayName: [{ key: 'displayName', field: this.displayName, clean: normalizeFullName }],
    specialty: [{ key: 'specialty', field: this.drafts.specialty, clean: normalizeFullName }],
    names: [
      { key: 'firstName', field: this.firstName, clean: normalizeFullName },
      { key: 'lastNamePaternal', field: this.lastNamePaternal, clean: normalizeFullName },
      { key: 'lastNameMaternal', field: this.lastNameMaternal, clean: normalizeFullName },
    ],
    bio: [{ key: 'bio', field: this.drafts.bio, clean: normalizeText }],
    email: [{ key: 'email', field: this.drafts.email, clean: normalizeEmail }],
    photoUrl: [{ key: 'photoUrl', field: this.drafts.photoUrl, clean: (v) => v.trim() }],
    displayOrder: [{ key: 'displayOrder', field: this.drafts.displayOrder, clean: (v) => v.trim() }],
  };

  // ── Lo que se lee con las filas cerradas ──────────────────────────────────
  protected readonly fullName = computed(() => {
    const { firstName, lastNamePaternal, lastNameMaternal } = this.profile();
    return [firstName, lastNamePaternal, lastNameMaternal].filter(Boolean).join(' ');
  });
  protected readonly phoneText = computed(() => formatPhone(this.profile().phone));
  protected readonly colorName = computed(() => doctorColorName(this.profile().color));
  /** El nombre del color que se está eligiendo, junto a la paleta. */
  protected readonly draftColorName = computed(() => doctorColorName(this.color()));
  protected readonly scheduleLines = computed(() => summarizeSchedule(this.profile().scheduleBlocks));
  /** Quien todavía no usó su invitación no puede aparecer en la web. */
  protected readonly pendingRegistration = computed(() => this.profile().registrationStatus === 'pending');

  /** Hay una fila abierta con un borrador distinto de lo guardado: salir pregunta antes (unsavedChangesGuard). */
  hasUnsavedChanges(): boolean {
    const row = this.editing();
    return row !== null && this.isDirty(row);
  }

  /** Cierra la fila abierta sin guardar y sin preguntar. */
  discard(): void {
    this.editing.set(null);
  }

  /** «Cambiar» o «Agregar»: abre la fila con lo guardado y lleva el foco a su primer campo. */
  open(row: RowId): void {
    if (this.saving()) {
      return;
    }
    const current = this.editing();
    if (current && this.isDirty(current)) {
      // Una fila a la vez, y lo escrito en la otra no se pierde sin avisar.
      this.rowError.set(PENDING_ROW_MESSAGE);
      this.focusFirstField(current);
      return;
    }
    this.resetDrafts();
    this.clearMarks();
    this.editing.set(row);
    this.focusFirstField(row);
  }

  /** «Cancelar» o Escape: la fila vuelve a mostrar lo guardado. */
  @HostListener('keydown.escape')
  protected cancel(): void {
    const row = this.editing();
    if (row && !this.saving()) {
      this.close(row);
    }
  }

  protected async save(): Promise<void> {
    const row = this.editing();
    if (!row || this.saving()) {
      return;
    }
    if (!this.canSave(row)) {
      this.focusProblem(row);
      return;
    }
    const changes = this.changesOf(row);
    if (Object.keys(changes).length === 0) {
      // Nada distinto de lo guardado: no hay qué mandar.
      this.close(row);
      return;
    }
    await this.send(row, changes);
  }

  /** «Mostrar» u «Ocultar» en la web: un toque y queda guardado; se deshace con el mismo botón. */
  protected async toggleBookable(): Promise<void> {
    if (this.saving()) {
      return;
    }
    const current = this.editing();
    if (current && this.isDirty(current)) {
      this.rowError.set(PENDING_ROW_MESSAGE);
      this.focusFirstField(current);
      return;
    }
    this.editing.set(null);
    this.clearMarks();
    this.saving.set(true);
    try {
      this.applySaved(
        'isBookable',
        await firstValueFrom(this.persist()({ isBookable: !this.profile().isBookable })),
      );
    } catch (err) {
      this.bookableError.set(backendMessage(err) ?? BOOKABLE_FAILED_MESSAGE);
    } finally {
      this.saving.set(false);
    }
  }

  protected onPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.phoneE164.set(event.e164);
    this.phoneOk.set(event.valid || isBareCallingCode(event.e164));
    this.rowError.set(null);
  }

  /** Al salir de un campo corto lo deja como se va a guardar: mayúscula inicial y un solo espacio. */
  protected tidy(target: Field<string>): void {
    if (target.value().trim()) {
      target.set(normalizeFullName(target.value()));
    }
  }

  /** Al salir de un campo corto: marca lo que falta y lo deja prolijo. */
  protected leave(row: TextRow): void {
    const draft = this.drafts[row.id];
    draft.markTouched();
    if (row.tidy) {
      this.tidy(draft);
    }
  }

  protected draftOf(id: SingleTextRowId): Field<string> {
    return this.drafts[id];
  }

  protected hintOf(id: SingleTextRowId): string {
    return id === 'email' && !this.pendingRegistration()
      ? REGISTERED_EMAIL_HINT
      : this.copy().hint[id];
  }

  protected labelOf(row: RowId): string {
    return ROW_LABEL[row];
  }

  protected missingOf(id: SingleTextRowId): string {
    return this.copy().missing[id];
  }

  /** "nombre público": sigue a «Cambiar» para quien usa lector de pantalla. */
  protected spokenLabel(row: RowId): string {
    return ROW_LABEL[row].toLowerCase();
  }

  /** Lo guardado de una fila de texto, tal como se lee. */
  protected textValue(key: TextKey): string {
    const value = this.profile()[key];
    return value === null || value === undefined ? '' : String(value);
  }

  private async send(row: RowId, changes: UpdateDoctorRowsRequest): Promise<void> {
    this.saving.set(true);
    this.rowError.set(null);
    try {
      this.applySaved(row, await firstValueFrom(this.persist()(changes)));
    } catch (err) {
      this.rowError.set(backendMessage(err) ?? SAVE_FAILED_MESSAGE);
      this.focusInRow('[data-action="save"]');
    } finally {
      this.saving.set(false);
    }
  }

  private applySaved(row: RowId, updated: DoctorProfile): void {
    this.saved.emit(updated);
    this.savedRow.set(row);
    this.announcement.set(`Guardado: ${ROW_LABEL[row]}.`);
    this.close(row);
  }

  private clearMarks(): void {
    this.rowError.set(null);
    this.bookableError.set(null);
    this.savedRow.set(null);
    this.announcement.set('');
  }

  private close(row: RowId): void {
    this.editing.set(null);
    this.rowError.set(null);
    this.focusToggle(row);
  }

  /** Cada fila vuelve a partir de lo guardado al abrirse. */
  private resetDrafts(): void {
    const saved = this.profile();
    for (const draft of Object.values(this.textDrafts).flat()) {
      draft.field.reset(this.textValue(draft.key));
    }
    this.phoneE164.set(saved.phone ?? '');
    this.phoneOk.set(true);
    this.color.set(saved.color.toLowerCase());
    this.schedule.set(plainBlocks(saved.scheduleBlocks));
  }

  private isDirty(row: RowId): boolean {
    const saved = this.profile();
    switch (row) {
      case 'isBookable':
        return false;
      case 'phone':
        return this.draftPhone() !== (saved.phone ?? '');
      case 'color':
        return this.color() !== saved.color.toLowerCase();
      case 'schedule':
        return !sameBlocks(this.schedule(), saved.scheduleBlocks);
      default:
        return this.textDrafts[row].some((draft) => draft.field.value() !== this.textValue(draft.key));
    }
  }

  /** Valida solo la fila abierta y deja a la vista lo que falta. */
  private canSave(row: RowId): boolean {
    switch (row) {
      case 'phone': {
        const problem = this.phoneProblem();
        this.rowError.set(problem);
        return problem === null;
      }
      case 'color':
      case 'isBookable':
        return true;
      case 'schedule':
        // El editor del horario ya muestra su propio mensaje.
        return this.scheduleProblem() === null;
      default: {
        const fields = this.textDrafts[row].map((draft) => draft.field);
        touchAll(...fields);
        return allValid(...fields);
      }
    }
  }

  /** Lo que se manda: solo los campos de la fila que cambiaron. */
  private changesOf(row: RowId): UpdateDoctorRowsRequest {
    if (!this.isDirty(row)) {
      return {};
    }
    switch (row) {
      case 'phone':
        return { phone: this.draftPhone() };
      case 'color':
        return { color: this.color() };
      case 'schedule':
        return { scheduleBlocks: plainBlocks(this.schedule()) };
      case 'displayOrder':
        return { displayOrder: Number(this.drafts.displayOrder.value()) };
      case 'isBookable':
        return {};
      default:
        return this.textChanges(row);
    }
  }

  private textChanges(row: Exclude<TextRowId, 'displayOrder'>): UpdateDoctorRowsRequest {
    const changes: Record<string, string> = {};
    for (const draft of this.textDrafts[row]) {
      const value = draft.clean(draft.field.value());
      if (value && value !== this.textValue(draft.key)) {
        changes[draft.key] = value;
      }
    }
    return changes;
  }

  /** El teléfono del borrador; "" si solo quedó el indicativo del país. */
  private draftPhone(): string {
    return isBareCallingCode(this.phoneE164()) ? '' : this.phoneE164();
  }

  private phoneProblem(): string | null {
    if (!this.phoneOk()) {
      return INVALID_PHONE_MESSAGE;
    }
    return !this.draftPhone() && this.profile().phone ? PHONE_REQUIRED_MESSAGE : null;
  }

  /**
   * Un campo que puede faltar, pero que no se deja vaciar si ya está cargado:
   * es mejor decirlo en la fila que cerrarla con el valor viejo.
   */
  private optionalField(key: TextKey, validate: (value: string) => string | null): Field<string> {
    return field<string>('', (v: string) => {
      const cleared = !v.trim() && this.textValue(key) !== '';
      return cleared ? (CLEAR_MESSAGE[key] ?? null) : validate(v);
    });
  }

  private focusFirstField(row: RowId): void {
    this.focusFirstMatch(row, FIRST_FIELD[row] ?? [`#${row}`]);
  }

  /** Al no poder guardar: el foco va al primer campo marcado y, si la fila no marca ninguno, al primero. */
  private focusProblem(row: RowId): void {
    this.focusFirstMatch(row, ['[aria-invalid="true"]', ...(FIRST_FIELD[row] ?? [`#${row}`])]);
  }

  private focusFirstMatch(row: RowId, selectors: readonly string[]): void {
    this.afterRender(() => {
      const editor = this.host.nativeElement.querySelector<HTMLElement>(`[data-editor="${row}"]`);
      for (const selector of selectors) {
        const target = editor?.querySelector<HTMLElement>(selector);
        if (target) {
          target.focus();
          return;
        }
      }
    });
  }

  /** Al cerrar, el teclado vuelve al botón «Cambiar» de esa fila. */
  private focusToggle(row: RowId): void {
    this.afterRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>(`[data-toggle="${row}"]`)?.focus(),
    );
  }

  private focusInRow(selector: string): void {
    this.afterRender(() =>
      this.host.nativeElement.querySelector<HTMLElement>(`[data-editor] ${selector}`)?.focus(),
    );
  }

  private afterRender(task: () => void): void {
    afterNextRender(task, { injector: this.injector });
  }
}
