import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  signal,
  computed,
  effect,
  untracked,
  OnInit,
} from '@angular/core';
import { Location } from '@angular/common';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { DoctorAgendaComponent } from '../../../appointments/components/doctor-agenda/doctor-agenda';
import { PatientsListComponent } from '../../../patients/components/patients-list/patients-list';
import { AdminDoctorInvitePanelComponent } from '../admin-doctor-invite-panel/admin-doctor-invite-panel';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { DOCTOR_COLOR_PALETTE } from '../../../../shared/constants/doctor-colors';
import { field, allValid, touchAll } from '../../../../shared/validation/field';
import { requiredTextError, optionalTextError, normalizeText } from '../../../../shared/validation/text.validator';
import { isValidEmail, normalizeEmail } from '../../../../shared/validation/email.validator';
import {
  normalizeFullName,
  validatePersonName,
  PERSON_NAME_MAX_LENGTH,
} from '../../../../shared/validation/full-name.validator';
import type { AdminDoctorSummary } from '../../models/admin-doctor.model';
import type { CreateDoctorRequest, UpdateDoctorRequest } from '../../models/admin-doctor.request';
import type { InviteChannel } from '../../../patient-invites/services/patient-invites.service';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { undecidedTitleError } from '../../../../shared/validation/public-name.validator';
import { UNSAVED_CHANGES_MESSAGE, type HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';

/** ?vista= de la URL: qué pantalla de Doctores está abierta (sin vista, la lista). */
const VIEW_PARAM: Record<Exclude<ViewMode, 'list'>, string> = {
  create: 'nuevo',
  edit: 'editar',
  detail: 'agenda',
  invite: 'invitar',
};

function viewFromParam(value: string | undefined): ViewMode {
  const entry = Object.entries(VIEW_PARAM).find(([, param]) => param === value);
  return (entry?.[0] as ViewMode | undefined) ?? 'list';
}

/** "Dr. Ana Pérez" a partir del título elegido y el nombre. */
function withTitle(title: 'Dr.' | 'Dra.', firstName: string, lastNamePaternal: string): string {
  const name = [normalizeFullName(firstName), normalizeFullName(lastNamePaternal)].filter(Boolean).join(' ');
  return name ? `${title} ${name}` : `${title} `;
}

const WEEKDAY_LABELS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

const DISPLAY_NAME_MAX_LENGTH = 200;
const DEACTIVATED_DOCTOR_MESSAGE = 'El doctor está dado de baja y ya no se puede editar.';
const SPECIALTY_MAX_LENGTH = 150;
const BIO_MAX_LENGTH = 2000;

type ViewMode = 'list' | 'create' | 'edit' | 'detail' | 'invite';
type DetailTab = 'agenda' | 'patients';
/** CLI-110: ver un doctor a la vez, o la agenda común de todos. */
type DetailView = 'doctor' | 'all';

interface ScheduleBlockDraft {
  weekday: number;
  start: string;
  end: string;
}

/** "" (todavía no tipeó nada) o "+591" (nada más que el indicativo) = no cargó teléfono — mismo criterio que step-patient-data.ts. */
function isBareCallingCode(e164: string): boolean {
  return e164 === '' || /^\+\d{1,3}$/.test(e164);
}

// Mismo mínimo que MinLength(3) del CreateDoctorDto (idéntico al de pacientes).
const MIN_NAME_LENGTH = 3;

/** Regla de nombre/apellido del doctor: `required` en el alta, opcional al editar (los doctores cargados antes de CLI-76 no los tienen). */
function personNameError(value: string, label: string, required: boolean): string | null {
  if (!value.trim()) return required ? `${label} es obligatorio.` : null;
  const err = validatePersonName(value);
  if (err === 'invalid-chars') return `${label} solo puede tener letras.`;
  if (err === 'too-long') return `${label} no puede superar los ${PERSON_NAME_MAX_LENGTH} caracteres.`;
  if (normalizeFullName(value).length < MIN_NAME_LENGTH) {
    return `${label} tiene que tener al menos ${MIN_NAME_LENGTH} caracteres.`;
  }
  return null;
}

/** Solo el formato: el email ya no es obligatorio por sí solo, alcanza con un contacto (email o teléfono) — ver `contactMissing`. */
function emailFieldError(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!isValidEmail(trimmed)) return 'El email no es válido.';
  return null;
}

/** Sugerencia para el nombre público: el admin elige Dr. o Dra. y lo ajusta a mano. */
function suggestPublicName(firstName: string, lastNamePaternal: string): string {
  const parts = [normalizeFullName(firstName), normalizeFullName(lastNamePaternal)].filter(Boolean);
  return parts.length > 0 ? `Dr./Dra. ${parts.join(' ')}` : '';
}

@Component({
  selector: 'app-admin-doctors',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent,
    FormsModule,
    PhoneInputComponent,
    AdminDoctorInvitePanelComponent,
    DoctorAgendaComponent,
    PatientsListComponent,
  ],
  templateUrl: './admin-doctors.html',
  styleUrl: './admin-doctors.scss',
})
export class AdminDoctorsComponent implements OnInit, HasUnsavedChanges {
  private readonly adminDoctorsService = inject(AdminDoctorsService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);

  /**
   * La pantalla abierta y el doctor van en la URL (?vista=editar&doctor=…):
   * Atrás vuelve a la lista y recargar deja donde estabas.
   */
  readonly vista = input<string | undefined>(undefined);
  readonly doctor = input<string | undefined>(undefined);
  /** Se abrió desde la lista: volver es Atrás en el historial. */
  private openedHere = false;
  /** Se escribió algo en el formulario y todavía no se guardó. */
  protected readonly formDirty = signal(false);
  /** Lo escrito en "Nuevo doctor" se conserva si se sale con Atrás y se vuelve. */
  private createDraftKept = false;
  /** "Aparece en la web para reservar" (solo al editar). */
  protected readonly isBookable = signal(true);

  protected readonly weekdayLabels = WEEKDAY_LABELS;

  protected readonly doctors = signal<AdminDoctorSummary[]>([]);
  protected readonly loading = signal(false);
  protected readonly loadError = signal<string | null>(null);

  protected readonly mode = signal<ViewMode>('list');
  protected readonly editingId = signal<string | null>(null);

  protected readonly firstNameField = field<string>('', (v) =>
    personNameError(v, 'El nombre', this.mode() === 'create'),
  );
  protected readonly lastNamePaternalField = field<string>('', (v) =>
    personNameError(v, 'El apellido paterno', this.mode() === 'create'),
  );
  protected readonly lastNameMaternalField = field<string>('', (v) => personNameError(v, 'El apellido materno', false));
  protected readonly displayNameField = field<string>(
    '',
    (v) => requiredTextError(v, DISPLAY_NAME_MAX_LENGTH) ?? undecidedTitleError(v),
  );
  protected readonly emailField = field<string>('', emailFieldError);
  protected readonly specialtyField = field<string>('', (v) => optionalTextError(v, SPECIALTY_MAX_LENGTH));
  protected readonly bioField = field<string>('', (v) => optionalTextError(v, BIO_MAX_LENGTH));
  protected readonly photoUrl = signal('');
  protected readonly displayOrder = signal<number | null>(null);
  /** Color en la agenda común — solo se edita (el alta asigna uno libre automáticamente, CLI-110). */
  protected readonly doctorColor = signal<string | null>(null);
  protected readonly colorPalette = DOCTOR_COLOR_PALETTE;
  protected readonly phoneE164 = signal('');
  protected readonly phoneOk = signal(true);
  protected readonly scheduleBlocks = signal<ScheduleBlockDraft[]>([]);

  // Mientras el admin no toque el nombre público a mano, se va armando solo con nombre + apellido paterno.
  private readonly publicNameEdited = signal(false);
  protected readonly contactAttempted = signal(false);

  // Paso 2 del alta (y "Enviar invitación" desde la lista): el doctor al que se le manda el link.
  protected readonly invitingDoctor = signal<AdminDoctorSummary | null>(null);

  protected readonly submitting = signal(false);
  protected readonly formError = signal<string | null>(null);
  protected readonly successMessage = signal<string | null>(null);
  private successTimeout: ReturnType<typeof setTimeout> | null = null;

  protected readonly confirmingDeactivateFor = signal<string | null>(null);
  protected readonly deactivating = signal(false);
  // CLI-201: misma confirmación en dos pasos para volver a habilitar.
  protected readonly confirmingReactivateFor = signal<string | null>(null);
  protected readonly reactivating = signal(false);

  // CLI-64: vista de detalle de solo lectura — agenda y pacientes de un
  // doctor elegido (con su propio selector, que incluye a los pendientes).
  protected readonly selectedDoctorId = signal<string | null>(null);
  protected readonly detailTab = signal<DetailTab>('agenda');
  protected readonly detailView = signal<DetailView>('doctor');

  /** Alcanza con un contacto: la invitación sale por email o por WhatsApp. */
  protected readonly contactMissing = computed(
    () => this.emailField.value().trim() === '' && isBareCallingCode(this.phoneE164()),
  );

  protected readonly formValid = computed(
    () =>
      allValid(
        this.firstNameField,
        this.lastNamePaternalField,
        this.lastNameMaternalField,
        this.displayNameField,
        this.specialtyField,
        this.bioField,
      ) &&
      this.emailField.error() === null &&
      this.phoneOk() &&
      !this.contactMissing(),
  );

  constructor() {
    effect(() => {
      const view = viewFromParam(this.vista());
      const id = this.doctor() ?? null;
      untracked(() => this.applyView(view, id));
    });
  }

  ngOnInit(): void {
    void this.loadDoctors();
  }

  hasUnsavedChanges(): boolean {
    return (this.mode() === 'create' || this.mode() === 'edit') && this.formDirty();
  }

  /** Lo que pide la URL, aplicado a la pantalla (también con Atrás y al recargar). */
  private applyView(view: ViewMode, id: string | null): void {
    switch (view) {
      case 'create':
        if (this.mode() !== 'create') {
          this.showCreate();
        }
        return;
      case 'edit':
        if (id && this.loadingEditId !== id && (this.mode() !== 'edit' || this.editingId() !== id)) {
          void this.showEdit(id);
        }
        return;
      case 'detail':
        if (id && (this.mode() !== 'detail' || this.selectedDoctorId() !== id)) {
          this.showDetail(id);
        }
        return;
      case 'invite': {
        // Al recargar en "Enviar invitación" la lista todavía no llegó: se aplica al cargarla.
        const target = this.doctors().find((d) => d.id === id);
        if (target && this.invitingDoctor()?.id !== id) {
          this.showInvite(target);
        }
        return;
      }
      default:
        this.showList();
    }
  }

  /** Cambia de pantalla al instante y lo deja en la URL (Atrás vuelve, recargar deja ahí). */
  private navigateTo(view: ViewMode, id: string | null = null): void {
    const fromList = this.mode() === 'list';
    this.applyView(view, id);
    if (view === 'list') {
      if (this.openedHere) {
        this.openedHere = false;
        this.location.back();
        return;
      }
      void this.router.navigate([], { queryParams: { vista: null, doctor: null }, replaceUrl: true });
      return;
    }
    // De la lista a una pantalla se suma una entrada (Atrás vuelve); entre pantallas, se reemplaza.
    this.openedHere = this.openedHere || fromList;
    void this.router.navigate([], {
      queryParams: { vista: VIEW_PARAM[view], doctor: id },
      replaceUrl: !fromList,
    });
  }

  private showList(): void {
    if (this.mode() === 'create' && this.formDirty()) {
      // Atrás desde "Nuevo doctor": lo escrito queda para cuando vuelva.
      this.createDraftKept = true;
    } else if (this.mode() === 'edit') {
      this.editingId.set(null);
      this.resetForm();
    }
    this.mode.set('list');
    this.selectedDoctorId.set(null);
    this.invitingDoctor.set(null);
  }

  private async loadDoctors(): Promise<void> {
    this.loading.set(true);
    this.loadError.set(null);
    try {
      const result = await firstValueFrom(this.adminDoctorsService.getAll());
      this.doctors.set(result);
      if (viewFromParam(this.vista()) === 'invite' && !this.invitingDoctor()) {
        this.applyView('invite', this.doctor() ?? null);
      }
    } catch {
      this.loadError.set('No se pudo cargar la lista de doctores.');
    } finally {
      this.loading.set(false);
    }
  }

  protected openDetail(doctorId: string): void {
    this.navigateTo('detail', doctorId);
  }

  private showDetail(doctorId: string): void {
    this.confirmingDeactivateFor.set(null);
    this.selectedDoctorId.set(doctorId);
    this.detailTab.set('agenda');
    this.detailView.set('doctor');
    this.mode.set('detail');
  }

  protected closeDetail(): void {
    this.navigateTo('list');
  }

  /** El selector de doctor del detalle: cambia de doctor sin volver a la lista. */
  protected onDetailDoctorChange(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    if (id) {
      this.navigateTo('detail', id);
    }
  }

  protected readonly selectedDoctorName = computed(() => {
    const id = this.selectedDoctorId();
    return this.doctors().find((d) => d.id === id)?.displayName ?? null;
  });

  protected setDetailTab(tab: DetailTab): void {
    this.detailTab.set(tab);
  }

  protected setDetailView(view: DetailView): void {
    this.detailView.set(view);
  }

  protected onColorPick(color: string): void {
    this.doctorColor.set(color.toLowerCase());
  }

  protected openCreate(): void {
    this.navigateTo('create');
  }

  private showCreate(): void {
    if (!this.createDraftKept) {
      this.resetForm();
      this.publicNameEdited.set(false);
    }
    this.createDraftKept = false;
    this.formError.set(null);
    this.mode.set('create');
  }

  protected openEdit(doctorId: string): void {
    this.navigateTo('edit', doctorId);
  }

  /** El doctor que se está trayendo para editar: la URL no lo vuelve a pedir. */
  private loadingEditId: string | null = null;

  private async showEdit(doctorId: string): Promise<void> {
    this.loadingEditId = doctorId;
    try {
      await this.loadForEdit(doctorId);
    } finally {
      this.loadingEditId = null;
    }
  }

  private async loadForEdit(doctorId: string): Promise<void> {
    this.confirmingDeactivateFor.set(null);
    this.formError.set(null);
    try {
      const detail = await firstValueFrom(this.adminDoctorsService.getById(doctorId));
      // CLI-198: un doctor dado de baja queda como historial, no se edita (la API también lo rechaza).
      if (!detail.isActive) {
        this.loadError.set(DEACTIVATED_DOCTOR_MESSAGE);
        this.navigateTo('list');
        return;
      }
      this.resetForm();
      this.firstNameField.reset(detail.firstName ?? '');
      this.lastNamePaternalField.reset(detail.lastNamePaternal ?? '');
      this.lastNameMaternalField.reset(detail.lastNameMaternal ?? '');
      this.displayNameField.reset(detail.displayName ?? '');
      this.emailField.reset(detail.email ?? '');
      this.phoneE164.set(detail.phone ?? '');
      this.specialtyField.reset(detail.specialty ?? '');
      this.bioField.reset(detail.bio ?? '');
      this.photoUrl.set(detail.photoUrl ?? '');
      this.displayOrder.set(detail.displayOrder);
      this.doctorColor.set(detail.color);
      this.isBookable.set(detail.isBookable);
      this.scheduleBlocks.set(detail.scheduleBlocks.map((b) => ({ ...b })));
      this.editingId.set(doctorId);
      this.publicNameEdited.set(true);
      this.mode.set('edit');
    } catch {
      this.formError.set('No se pudo cargar los datos del doctor.');
    }
  }

  /** "Volver a doctores": si hay algo escrito sin guardar, pregunta antes de perderlo. */
  protected closeForm(): void {
    if (this.formDirty() && !globalThis.confirm(UNSAVED_CHANGES_MESSAGE)) {
      return;
    }
    this.formDirty.set(false);
    this.createDraftKept = false;
    this.navigateTo('list');
  }

  /** Cualquier campo que se toca marca el formulario con cambios sin guardar. */
  protected markFormDirty(): void {
    this.formDirty.set(true);
  }

  /** "Dr." o "Dra." de un toque: arma el nombre público con el nombre y el apellido. */
  protected setTitle(title: 'Dr.' | 'Dra.'): void {
    this.displayNameField.set(withTitle(title, this.firstNameField.value(), this.lastNamePaternalField.value()));
    this.publicNameEdited.set(true);
    this.formDirty.set(true);
  }

  protected readonly chosenTitle = computed(() => {
    const value = this.displayNameField.value();
    if (value.startsWith('Dra.')) {
      return 'Dra.';
    }
    return value.startsWith('Dr.') && !value.startsWith('Dr./') ? 'Dr.' : null;
  });

  private resetForm(): void {
    this.firstNameField.reset('');
    this.lastNamePaternalField.reset('');
    this.lastNameMaternalField.reset('');
    this.displayNameField.reset('');
    this.emailField.reset('');
    this.phoneE164.set('');
    this.phoneOk.set(true);
    this.specialtyField.reset('');
    this.bioField.reset('');
    this.photoUrl.set('');
    this.displayOrder.set(null);
    this.doctorColor.set(null);
    this.scheduleBlocks.set([]);
    this.isBookable.set(true);
    this.formError.set(null);
    this.contactAttempted.set(false);
    this.formDirty.set(false);
  }

  protected onNamePartInput(target: 'first' | 'paternal', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    (target === 'first' ? this.firstNameField : this.lastNamePaternalField).set(value);
    if (this.mode() === 'create' && !this.publicNameEdited()) {
      this.displayNameField.set(suggestPublicName(this.firstNameField.value(), this.lastNamePaternalField.value()));
    }
  }

  protected onPublicNameInput(event: Event): void {
    this.publicNameEdited.set(true);
    this.displayNameField.set((event.target as HTMLInputElement).value);
  }

  protected onPhoneChange(event: { e164: string; valid: boolean }): void {
    this.phoneE164.set(event.e164);
    this.phoneOk.set(event.valid || isBareCallingCode(event.e164));
  }

  protected onDisplayOrderInput(event: Event): void {
    const raw = (event.target as HTMLInputElement).value;
    this.displayOrder.set(raw === '' ? null : Number(raw));
  }

  protected addScheduleBlock(): void {
    this.scheduleBlocks.update((blocks) => [...blocks, { weekday: 1, start: '09:00', end: '12:00' }]);
  }

  protected removeScheduleBlock(index: number): void {
    this.scheduleBlocks.update((blocks) => blocks.filter((_, i) => i !== index));
  }

  protected setBlockWeekday(index: number, event: Event): void {
    const weekday = Number((event.target as HTMLSelectElement).value);
    this.scheduleBlocks.update((blocks) => blocks.map((b, i) => (i === index ? { ...b, weekday } : b)));
  }

  protected setBlockStart(index: number, event: Event): void {
    const start = (event.target as HTMLInputElement).value;
    this.scheduleBlocks.update((blocks) => blocks.map((b, i) => (i === index ? { ...b, start } : b)));
  }

  protected setBlockEnd(index: number, event: Event): void {
    const end = (event.target as HTMLInputElement).value;
    this.scheduleBlocks.update((blocks) => blocks.map((b, i) => (i === index ? { ...b, end } : b)));
  }

  protected async submit(): Promise<void> {
    this.contactAttempted.set(true);
    touchAll(
      this.firstNameField,
      this.lastNamePaternalField,
      this.lastNameMaternalField,
      this.displayNameField,
      this.emailField,
      this.specialtyField,
      this.bioField,
    );
    if (!this.formValid()) {
      return;
    }

    this.submitting.set(true);
    this.formError.set(null);
    try {
      const shared = {
        displayName: normalizeText(this.displayNameField.value()),
        email: normalizeEmail(this.emailField.value()) || undefined,
        phone: isBareCallingCode(this.phoneE164()) ? undefined : this.phoneE164(),
        specialty: this.specialtyField.value().trim() || undefined,
        bio: this.bioField.value().trim() || undefined,
        photoUrl: this.photoUrl().trim() || undefined,
        displayOrder: this.displayOrder() ?? undefined,
        scheduleBlocks: this.scheduleBlocks().map((b) => ({ weekday: b.weekday, start: b.start, end: b.end })),
      };

      const firstName = normalizeFullName(this.firstNameField.value());
      const lastNamePaternal = normalizeFullName(this.lastNamePaternalField.value());
      const lastNameMaternal = normalizeFullName(this.lastNameMaternalField.value()) || undefined;

      if (this.mode() === 'create') {
        const request: CreateDoctorRequest = { ...shared, firstName, lastNamePaternal, lastNameMaternal };
        const result = await firstValueFrom(this.adminDoctorsService.create(request));
        this.formDirty.set(false);
        this.resetForm();
        await this.loadDoctors();
        // Paso 2: el doctor ya existe como pendiente, ahora se elige cómo mandarle el link.
        this.navigateTo('invite', result.doctor.id);
      } else {
        const id = this.editingId();
        if (!id) {
          return;
        }
        // Un doctor cargado antes de CLI-76 puede seguir editándose sin nombre/apellidos: vacío = no tocar.
        const request: UpdateDoctorRequest = {
          ...shared,
          isBookable: this.isBookable(),
          color: this.doctorColor() ?? undefined,
          firstName: firstName || undefined,
          lastNamePaternal: lastNamePaternal || undefined,
          lastNameMaternal,
        };
        await firstValueFrom(this.adminDoctorsService.update(id, request));
        this.formDirty.set(false);
        await this.loadDoctors();
        this.navigateTo('list');
        this.showSuccess('Doctor actualizado correctamente.');
      }
    } catch (error) {
      this.formError.set(this.messageFor(error));
    } finally {
      this.submitting.set(false);
    }
  }

  /** Abre el paso "Enviar invitación" para un doctor pendiente (recién creado o desde la lista). */
  protected openInvite(doctor: AdminDoctorSummary): void {
    this.navigateTo('invite', doctor.id);
  }

  private showInvite(doctor: AdminDoctorSummary): void {
    this.confirmingDeactivateFor.set(null);
    this.invitingDoctor.set(doctor);
    this.mode.set('invite');
  }

  protected closeInvite(): void {
    this.navigateTo('list');
  }

  protected onInviteSent(channel: InviteChannel): void {
    this.closeInvite();
    this.showSuccess(
      channel === 'email'
        ? 'Invitación enviada por email.'
        : 'Se abrió WhatsApp con el mensaje listo para enviar.',
    );
  }

  /** "Editar datos de contacto" desde el panel de invitación: vuelve al form de edición de ese doctor. */
  protected async editInvitedDoctor(): Promise<void> {
    const doctor = this.invitingDoctor();
    if (!doctor) {
      return;
    }
    this.navigateTo('edit', doctor.id);
  }

  /** Estado que ve el admin en la lista: la baja pesa más que el registro, y el registro más que la reserva. */
  protected statusOf(doctor: AdminDoctorSummary): 'inactive' | 'pending' | 'unbookable' | 'active' {
    if (!doctor.isActive) return 'inactive';
    if (doctor.registrationStatus === 'pending') return 'pending';
    return doctor.isBookable ? 'active' : 'unbookable';
  }

  protected requestDeactivate(doctorId: string): void {
    this.confirmingReactivateFor.set(null);
    this.confirmingDeactivateFor.set(doctorId);
  }

  protected requestReactivate(doctorId: string): void {
    this.confirmingDeactivateFor.set(null);
    this.confirmingReactivateFor.set(doctorId);
  }

  protected cancelReactivate(): void {
    this.confirmingReactivateFor.set(null);
  }

  protected async confirmReactivate(doctorId: string): Promise<void> {
    this.reactivating.set(true);
    this.loadError.set(null);
    try {
      await firstValueFrom(this.adminDoctorsService.reactivate(doctorId));
      this.confirmingReactivateFor.set(null);
      await this.loadDoctors();
      this.showSuccess('Doctor habilitado de nuevo.');
    } catch {
      this.loadError.set('No se pudo volver a habilitar al doctor.');
    } finally {
      this.reactivating.set(false);
    }
  }

  protected cancelDeactivate(): void {
    this.confirmingDeactivateFor.set(null);
  }

  protected async confirmDeactivate(doctorId: string): Promise<void> {
    this.deactivating.set(true);
    try {
      await firstValueFrom(this.adminDoctorsService.deactivate(doctorId));
      this.confirmingDeactivateFor.set(null);
      await this.loadDoctors();
      this.showSuccess('Doctor dado de baja.');
    } catch {
      this.loadError.set('No se pudo dar de baja al doctor.');
    } finally {
      this.deactivating.set(false);
    }
  }

  private showSuccess(message: string): void {
    if (this.successTimeout !== null) {
      clearTimeout(this.successTimeout);
    }
    this.successMessage.set(message);
    this.successTimeout = setTimeout(() => {
      this.successMessage.set(null);
      this.successTimeout = null;
    }, 6000);
  }

  private messageFor(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 409) {
      return error.error?.message === 'El doctor está dado de baja'
        ? DEACTIVATED_DOCTOR_MESSAGE
        : 'Ya existe un usuario con ese email.';
    }
    return 'Ocurrió un error. Intenta nuevamente.';
  }
}
