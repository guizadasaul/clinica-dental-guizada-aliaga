import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  HostListener,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import parsePhoneNumberFromString from 'libphonenumber-js';
import { AuthService } from '../../../../auth/application/auth.service';
import {
  UNSAVED_CHANGES_MESSAGE,
  type HasUnsavedChanges,
} from '../../../../core/guards/unsaved-changes.guard';
import { DoctorProfileService } from '../../services/doctor-profile.service';
import type { DoctorProfile, UpdateDoctorProfileRequest } from '../../models/doctor-profile.model';
import { PwaDeviceSectionComponent } from '../../../pwa/components/pwa-device-section/pwa-device-section';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { ColorPickerComponent } from '../../../../shared/ui/color-picker/color-picker';
import { ScheduleEditorComponent } from '../../../../shared/ui/schedule-editor/schedule-editor';
import { doctorColorName } from '../../../../shared/constants/doctor-colors';
import { allValid, field, touchAll, type Field } from '../../../../shared/validation/field';
import {
  PERSON_NAME_MAX_LENGTH,
  normalizeFullName,
  validatePersonName,
} from '../../../../shared/validation/full-name.validator';
import {
  normalizeText,
  optionalTextError,
  requiredTextError,
} from '../../../../shared/validation/text.validator';
import {
  EMPTY_SCHEDULE_TEXT,
  scheduleError,
  summarizeSchedule,
  type ScheduleBlock,
} from '../../../../shared/utils/schedule-blocks.util';
import { undecidedTitleError } from '../../../../shared/validation/public-name.validator';

const DISPLAY_NAME_MAX_LENGTH = 200;
const SPECIALTY_MAX_LENGTH = 150;
const BIO_MAX_LENGTH = 2000;
const MIN_NAME_LENGTH = 3;

/** Las filas que se editan en el lugar. El correo no está: lo cambia el administrador. */
type RowId = 'displayName' | 'specialty' | 'names' | 'bio' | 'phone' | 'color' | 'schedule';
/** Las filas que son uno o más campos de texto. */
type TextRowId = 'displayName' | 'specialty' | 'names' | 'bio';
type TextKey =
  'displayName' | 'specialty' | 'firstName' | 'lastNamePaternal' | 'lastNameMaternal' | 'bio';

/** Un campo de texto de una fila: su borrador y cómo queda al guardarlo. */
interface TextDraft {
  readonly key: TextKey;
  readonly field: Field<string>;
  readonly clean: (value: string) => string;
}

const ROW_LABEL: Record<RowId, string> = {
  displayName: 'Nombre público',
  specialty: 'Especialidad',
  names: 'Nombre y apellidos',
  bio: 'Presentación',
  phone: 'Teléfono',
  color: 'Color en la agenda',
  schedule: 'Horario de atención',
};

/** Dónde va el foco al abrir cada fila: el primer selector que exista. */
const FIRST_FIELD: Record<RowId, readonly string[]> = {
  displayName: ['#displayName'],
  specialty: ['#specialty'],
  names: ['#firstName'],
  bio: ['#bio'],
  phone: ['.phone-input__national'],
  color: ['.color-picker__swatch--active', '.color-picker__swatch'],
  schedule: ['.schedule__row select', '.schedule__add'],
};

/**
 * `?editar=horario`: el horario llega abierto. El Inicio lo usa en «Cargar mi
 * horario», para no dejar al doctor arriba del perfil buscando la fila.
 */
const EDIT_PARAM = 'editar';
const EDIT_SCHEDULE = 'horario';

const PENDING_ROW_MESSAGE = 'Guarda o cancela este cambio antes de cambiar otro dato.';
const SAVE_FAILED_MESSAGE =
  'No pudimos guardar el cambio. Lo que escribiste sigue aquí; inténtalo de nuevo.';
const INVALID_PHONE_MESSAGE = 'Revisa el número: no parece un teléfono válido.';
const PHONE_REQUIRED_MESSAGE = 'El teléfono no se puede dejar vacío. Escribe el nuevo o cancela.';
const SPECIALTY_REQUIRED_MESSAGE =
  'La especialidad no se puede dejar vacía. Escribe otra o cancela.';
const BIO_REQUIRED_MESSAGE = 'La presentación no se puede dejar vacía. Escribe otra o cancela.';
const FIRST_NAME_REQUIRED_MESSAGE = 'El nombre no se puede dejar vacío. Escribe otro o cancela.';
const PATERNAL_REQUIRED_MESSAGE =
  'El apellido paterno no se puede dejar vacío. Escribe otro o cancela.';
const MATERNAL_REQUIRED_MESSAGE =
  'El apellido materno no se puede dejar vacío. Escribe otro o cancela.';

/** "" (aún no tocó el campo) o "+591" (solo el indicativo): no hay un número cargado. */
function isBareCallingCode(e164: string): boolean {
  return e164 === '' || /^\+\d{1,3}$/.test(e164);
}

function personNameError(value: string, label: string): string | null {
  if (!value.trim()) {
    return null;
  }
  const err = validatePersonName(value);
  if (err === 'invalid-chars') {
    return `${label} solo puede tener letras.`;
  }
  if (err === 'too-long') {
    return `${label} no puede superar los ${PERSON_NAME_MAX_LENGTH} caracteres.`;
  }
  if (normalizeFullName(value).length < MIN_NAME_LENGTH) {
    return `${label} tiene que tener al menos ${MIN_NAME_LENGTH} caracteres.`;
  }
  return null;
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

/** Iniciales para el avatar, sin contar el "Dr." o "Dra." del nombre público. */
function initialsOf(name: string): string {
  const words = name
    .replace(/^(Dr|Dra)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return words
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}

/** "+59171234567" → "+591 71234567"; si no se puede leer, tal cual llegó. */
function formatPhone(phone: string | null): string | null {
  if (!phone) {
    return null;
  }
  return parsePhoneNumberFromString(phone)?.formatInternational() ?? phone;
}

/** Lleva el elemento arriba de la pantalla, sin animación. */
function scrollToStart(element: HTMLElement | null): void {
  if (typeof element?.scrollIntoView === 'function') {
    element.scrollIntoView({ block: 'start' });
  }
}

function plainBlocks(blocks: readonly ScheduleBlock[]): ScheduleBlock[] {
  return blocks.map((b) => ({ weekday: b.weekday, start: b.start, end: b.end }));
}

function sameBlocks(a: readonly ScheduleBlock[], b: readonly ScheduleBlock[]): boolean {
  return JSON.stringify(plainBlocks(a)) === JSON.stringify(plainBlocks(b));
}

/**
 * «Mi perfil» del doctor: quién es, cómo lo ven los pacientes, su agenda y la
 * app en este dispositivo. Cada dato es una fila que se edita en el lugar, de
 * a una por vez, con su «Guardar» y su «Cancelar»; al guardar se manda solo el
 * campo de esa fila (PATCH /doctors/me) y el error de la API queda en la fila.
 * El correo no se edita (es su acceso) y tampoco si es reservable: eso es del
 * administrador.
 */
@Component({
  selector: 'app-doctor-profile',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    PhoneInputComponent,
    ColorPickerComponent,
    ScheduleEditorComponent,
    PwaDeviceSectionComponent,
  ],
  templateUrl: './doctor-profile.html',
  styleUrl: './doctor-profile.scss',
})
export class DoctorProfileComponent implements OnInit, HasUnsavedChanges {
  private readonly profileService = inject(DoctorProfileService);
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly loading = signal(true);
  protected readonly loadError = signal(false);
  /** Lo guardado: lo que muestran las filas cerradas. */
  protected readonly profile = signal<DoctorProfile | null>(null);

  /** La fila abierta; solo una a la vez. */
  protected readonly editing = signal<RowId | null>(null);
  protected readonly saving = signal(false);
  /** Lo que salió mal en la fila abierta (lo dice la API, o una validación de la fila). */
  protected readonly rowError = signal<string | null>(null);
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
  protected readonly firstName = field<string>(
    '',
    (v: string) =>
      this.clearError('firstName', v, FIRST_NAME_REQUIRED_MESSAGE) ??
      personNameError(v, 'El nombre'),
  );
  protected readonly lastNamePaternal = field<string>(
    '',
    (v: string) =>
      this.clearError('lastNamePaternal', v, PATERNAL_REQUIRED_MESSAGE) ??
      personNameError(v, 'El apellido paterno'),
  );
  protected readonly lastNameMaternal = field<string>(
    '',
    (v: string) =>
      this.clearError('lastNameMaternal', v, MATERNAL_REQUIRED_MESSAGE) ??
      personNameError(v, 'El apellido materno'),
  );
  protected readonly specialty = field<string>(
    '',
    (v: string) =>
      this.clearError('specialty', v, SPECIALTY_REQUIRED_MESSAGE) ??
      optionalTextError(v, SPECIALTY_MAX_LENGTH, MIN_NAME_LENGTH),
  );
  protected readonly bio = field<string>(
    '',
    (v: string) =>
      this.clearError('bio', v, BIO_REQUIRED_MESSAGE) ??
      optionalTextError(v, BIO_MAX_LENGTH, MIN_NAME_LENGTH),
  );

  protected readonly phoneE164 = signal('');
  private readonly phoneOk = signal(true);
  protected readonly color = signal('#2563eb');
  protected readonly schedule = signal<ScheduleBlock[]>([]);
  private readonly scheduleProblem = computed(() => scheduleError(this.schedule()));

  private readonly textDrafts: Record<TextRowId, readonly TextDraft[]> = {
    displayName: [{ key: 'displayName', field: this.displayName, clean: normalizeFullName }],
    specialty: [{ key: 'specialty', field: this.specialty, clean: normalizeFullName }],
    names: [
      { key: 'firstName', field: this.firstName, clean: normalizeFullName },
      { key: 'lastNamePaternal', field: this.lastNamePaternal, clean: normalizeFullName },
      { key: 'lastNameMaternal', field: this.lastNameMaternal, clean: normalizeFullName },
    ],
    bio: [{ key: 'bio', field: this.bio, clean: normalizeText }],
  };

  // ── Lo que se lee con las filas cerradas ──────────────────────────────────
  /** El nombre de la tarjeta: el guardado y, mientras carga, el de la sesión. */
  protected readonly name = computed(
    () => this.profile()?.displayName ?? this.authService.currentUser()?.displayName ?? '',
  );
  protected readonly initials = computed(() => initialsOf(this.name()));
  protected readonly agendaColor = computed(() => this.profile()?.color ?? null);
  protected readonly fullName = computed(() => {
    const saved = this.profile();
    return [saved?.firstName, saved?.lastNamePaternal, saved?.lastNameMaternal]
      .filter(Boolean)
      .join(' ');
  });
  protected readonly phoneText = computed(() => formatPhone(this.profile()?.phone ?? null));
  protected readonly colorName = computed(() => doctorColorName(this.profile()?.color ?? ''));
  /** El nombre del color que se está eligiendo, junto a la paleta. */
  protected readonly draftColorName = computed(() => doctorColorName(this.color()));
  protected readonly scheduleLines = computed(() =>
    summarizeSchedule(this.profile()?.scheduleBlocks ?? []),
  );
  protected readonly emptyScheduleText = EMPTY_SCHEDULE_TEXT;

  /** Hay una fila abierta con un borrador distinto de lo guardado: salir pregunta antes (unsavedChangesGuard). */
  hasUnsavedChanges(): boolean {
    const row = this.editing();
    return row !== null && this.isDirty(row);
  }

  ngOnInit(): void {
    void this.load();
  }

  private async load(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(false);
    try {
      this.profile.set(await firstValueFrom(this.profileService.getMine()));
    } catch {
      this.loadError.set(true);
    } finally {
      this.loading.set(false);
    }
    this.openRequestedRow();
  }

  /**
   * Con `?editar=horario`, cuando el perfil ya cargó: abre esa fila, la trae a
   * la vista y quita el parámetro (sin dejar otra entrada en el historial),
   * así recargar no la vuelve a abrir.
   */
  private openRequestedRow(): void {
    if (this.route.snapshot.queryParamMap.get(EDIT_PARAM) !== EDIT_SCHEDULE || !this.profile()) {
      return;
    }
    this.open('schedule');
    this.afterRender(() =>
      scrollToStart(this.host.nativeElement.querySelector<HTMLElement>('[data-row="schedule"]')),
    );
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { [EDIT_PARAM]: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  protected retry(): void {
    void this.load();
  }

  /** «Cambiar» o «Agregar»: abre la fila con lo guardado y lleva el foco a su primer campo. */
  protected open(row: RowId): void {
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
    this.rowError.set(null);
    this.savedRow.set(null);
    this.announcement.set('');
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
    this.saving.set(true);
    this.rowError.set(null);
    try {
      const updated = await firstValueFrom(this.profileService.updateMine(changes));
      this.applySaved(row, updated);
    } catch (err) {
      this.rowError.set(backendMessage(err) ?? SAVE_FAILED_MESSAGE);
      this.focusInRow('[data-action="save"]');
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

  /** En el celular «Cerrar sesión» está al final del perfil; en escritorio, en el menú lateral. */
  protected async logout(): Promise<void> {
    if (this.hasUnsavedChanges() && !globalThis.confirm(UNSAVED_CHANGES_MESSAGE)) {
      return;
    }
    // La fila abierta se descarta aquí: así el guard de la ruta no pregunta
    // de nuevo cuando la sesión ya está cerrada.
    this.editing.set(null);
    await this.authService.logout();
    await this.router.navigate(['/auth/login']);
  }

  private applySaved(row: RowId, updated: DoctorProfile): void {
    this.profile.set(updated);
    if (row === 'displayName' && updated.displayName) {
      // El menú del panel muestra el nombre nuevo sin recargar.
      this.authService.setDisplayName(updated.displayName);
    }
    this.savedRow.set(row);
    this.announcement.set(`Guardado: ${ROW_LABEL[row]}.`);
    this.close(row);
  }

  private close(row: RowId): void {
    this.editing.set(null);
    this.rowError.set(null);
    this.focusToggle(row);
  }

  /** Cada fila vuelve a partir de lo guardado al abrirse. */
  private resetDrafts(): void {
    const saved = this.profile();
    if (!saved) {
      return;
    }
    for (const draft of Object.values(this.textDrafts).flat()) {
      draft.field.reset(saved[draft.key] ?? '');
    }
    this.phoneE164.set(saved.phone ?? '');
    this.phoneOk.set(true);
    this.color.set(saved.color.toLowerCase());
    this.schedule.set(plainBlocks(saved.scheduleBlocks));
  }

  private isDirty(row: RowId): boolean {
    const saved = this.profile();
    if (!saved) {
      return false;
    }
    switch (row) {
      case 'phone':
        return this.draftPhone() !== (saved.phone ?? '');
      case 'color':
        return this.color() !== saved.color.toLowerCase();
      case 'schedule':
        return !sameBlocks(this.schedule(), saved.scheduleBlocks);
      default:
        return this.textDrafts[row].some(
          (draft) => draft.field.value() !== (saved[draft.key] ?? ''),
        );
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
  private changesOf(row: RowId): UpdateDoctorProfileRequest {
    const saved = this.profile();
    if (!saved || !this.isDirty(row)) {
      return {};
    }
    switch (row) {
      case 'phone':
        return { phone: this.draftPhone() };
      case 'color':
        return { color: this.color() };
      case 'schedule':
        return { scheduleBlocks: plainBlocks(this.schedule()) };
      default:
        return this.textChanges(row, saved);
    }
  }

  private textChanges(row: TextRowId, saved: DoctorProfile): UpdateDoctorProfileRequest {
    const changes: UpdateDoctorProfileRequest = {};
    for (const draft of this.textDrafts[row]) {
      const value = draft.clean(draft.field.value());
      if (value && value !== (saved[draft.key] ?? '')) {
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
    return !this.draftPhone() && this.hasSaved('phone') ? PHONE_REQUIRED_MESSAGE : null;
  }

  private hasSaved(key: TextKey | 'phone'): boolean {
    return Boolean(this.profile()?.[key]);
  }

  /**
   * La API no deja vaciar un dato ya cargado (un texto vacío cuenta como «sin
   * cambios»): es mejor decirlo en la fila que cerrarla con el valor viejo.
   */
  private clearError(key: TextKey, value: string, message: string): string | null {
    return !value.trim() && this.hasSaved(key) ? message : null;
  }

  private focusFirstField(row: RowId): void {
    this.focusFirstMatch(row, FIRST_FIELD[row]);
  }

  /** Al no poder guardar: el foco va al primer campo marcado y, si la fila no marca ninguno, al primero. */
  private focusProblem(row: RowId): void {
    this.focusFirstMatch(row, ['[aria-invalid="true"]', ...FIRST_FIELD[row]]);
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
