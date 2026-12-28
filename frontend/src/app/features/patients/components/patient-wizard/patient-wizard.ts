import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  output,
  signal,
  computed,
  effect,
  viewChild,
  OnInit,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { catchError, firstValueFrom, of, type Observable } from 'rxjs';
import { PatientsService } from '../../services/patients.service';
import { DiagnosesService } from '../../../diagnoses/services/diagnoses.service';
import { MedicalConditionsService } from '../../../medical-conditions/services/medical-conditions.service';
import { StepPatientDataComponent } from './steps/step-patient-data/step-patient-data';
import { StepMedicalHistoryComponent } from './steps/step-medical-history/step-medical-history';
import { StepOralHygieneComponent } from './steps/step-oral-hygiene/step-oral-hygiene';
import type { OralHygieneSubmit } from './steps/step-oral-hygiene/step-oral-hygiene';
import { StepOdontogramComponent, type DentalExamMode } from './steps/step-odontogram/step-odontogram';
import type {
  ClinicalExam,
  HygieneHabits,
  MedicalHistory,
  Patient,
  PatientFieldOptions,
} from '../../models/patient.model';
import { EMPTY_FIELD_OPTIONS } from '../../models/patient.model';
import type { PatientPrefill } from '../../models/patient-prefill';
import type { DentalExam, DentalExamVersionSummary } from '../../models/dental-exam.model';
import type { DiagnosisCategory } from '../../../diagnoses/models/diagnosis.model';
import type { MedicalCondition } from '../../../medical-conditions/models/medical-condition.model';
import type {
  CreatePatientRequest,
  CreateMedicalHistoryRequest,
} from '../../models/patient.request';
import type { CreateDentalExamRequest } from '../../models/dental-exam.request';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import {
  UNSAVED_CHANGES_MESSAGE,
  type HasUnsavedChanges,
} from '../../../../core/guards/unsaved-changes.guard';
import {
  changesDiagnosis,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';

interface WizardStep {
  readonly number: number;
  readonly label: string;
}

// 4 pasos (CLI-40) — los que eran "Hábitos de higiene" y "Examen clínico" se
// fusionaron en un único paso "Higiene bucal" (ver step-oral-hygiene).
const STEPS: WizardStep[] = [
  { number: 1, label: 'Datos personales' },
  { number: 2, label: 'Antecedentes personales' },
  { number: 3, label: 'Higiene bucal' },
  { number: 4, label: 'Examen dental' },
];

/** `message` del cuerpo de un HttpErrorResponse (string o string[] de class-validator), si trae algo usable. */
function backendMessage(err: unknown): string | null {
  if (!err || typeof err !== 'object' || !('error' in err)) {
    return null;
  }
  const body = (err as { error?: unknown }).error;
  if (!body || typeof body !== 'object' || !('message' in body)) {
    return null;
  }
  return messageText((body as { message?: unknown }).message);
}

/** El backend rechazó el pedido (400, 409, 422): hay algo que corregir, reintentar igual no sirve. */
function isClientError(err: unknown): boolean {
  const status = err && typeof err === 'object' ? (err as { status?: unknown }).status : undefined;
  return status === 400 || status === 409 || status === 422;
}

function messageText(message: unknown): string | null {
  if (typeof message === 'string') {
    return message.trim() ? message : null;
  }
  if (Array.isArray(message)) {
    const lines = message.filter((m): m is string => typeof m === 'string' && m.trim() !== '');
    return lines.length > 0 ? lines.join(' ') : null;
  }
  return null;
}

@Component({
  selector: 'app-patient-wizard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, 
    StepPatientDataComponent,
    StepMedicalHistoryComponent,
    StepOralHygieneComponent,
    StepOdontogramComponent,
  ],
  templateUrl: './patient-wizard.html',
  styleUrl: './patient-wizard.scss',
})
export class PatientWizardComponent implements OnInit, HasUnsavedChanges {
  private readonly patientsService = inject(PatientsService);
  private readonly diagnosesService = inject(DiagnosesService);
  private readonly medicalConditionsService = inject(MedicalConditionsService);

  /** Vacío = paciente nuevo, sin una persona preexistente (CLI-171). */
  readonly userId = input('');
  readonly existingPatientId = input<string | null>(null);
  /** Paciente ya cargado (viene de patients-list.html, que ya tiene el objeto completo en el
   * template) — permite precargar el paso 1 en vez de abrirlo en blanco sobre una ficha existente. */
  readonly existingPatient = input<Patient | null>(null);
  /** Paciente nuevo: lo que ya se sabe de la persona (se anotó al darle hora). */
  readonly prefill = input<PatientPrefill | null>(null);
  /** Paso donde arranca al editar un paciente existente — 4 (examen dental) por defecto. La agenda del doctor pasa 2 para abrir el historial clínico completo. */
  readonly startStep = input(4);
  /**
   * CLI-269: retomar una ficha a medias ("Registrar diagnóstico"). Arranca en
   * el primer paso que falta según lo guardado: con historial, higiene y
   * examen clínico, directo en el paso 4.
   */
  readonly resume = input(false);
  /** Paso del examen dental: `new` = diagnóstico nuevo en blanco, `correct` = corregir el vigente (CLI-109). */
  readonly examMode = input<DentalExamMode>('correct');
  /** Textos para volver (CLI-264: desde la agenda vuelven a la agenda, no a la lista). */
  readonly backLabel = input('Volver a la lista');
  readonly finishLabel = input('Volver a la lista de pacientes');
  /** Al editar una ficha, su nombre bajo el título. */
  readonly patientName = input<string | null>(null);
  /** La ficha nueva ya existe (al llegar al paso 3), aunque falten la higiene y el examen dental: su id. */
  readonly patientCreated = output<string>();
  /** Al terminar, con el id de la ficha (CLI-264: la agenda le crea la cita). */
  readonly wizardComplete = output<string | null>();
  readonly cancelled = output<void>();

  protected readonly steps = STEPS;
  protected readonly currentStep = signal(1);
  protected readonly patientId = signal<string | null>(null);
  protected readonly loading = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly done = signal(false);
  /** CLI-269: mientras se decide en qué paso retomar no se muestra ninguno. */
  protected readonly resuming = signal(false);

  /**
   * Lo ya guardado de la ficha (CLI-269): precarga los pasos 2 y 3 para que
   * volver a ellos muestre lo cargado y avanzar no lo pise con blancos.
   */
  protected readonly savedMedicalHistory = signal<MedicalHistory | null>(null);
  protected readonly savedHygieneHabits = signal<HygieneHabits | null>(null);
  protected readonly savedClinicalExam = signal<ClinicalExam | null>(null);

  /**
   * Pasos que ya se abrieron (CLI-182). Los pasos 1 a 3 quedan montados (solo
   * se ocultan) para conservar lo que el doctor escribió: volver atrás no
   * puede vaciar los formularios.
   */
  protected readonly visitedSteps = signal<number[]>([]);

  /**
   * Alta de un paciente nuevo: el paso 1 espera aquí, y el paciente se crea con
   * sus antecedentes al pasar del paso 2 al 3. Cerrar el asistente antes no
   * deja nada creado (CLI-182).
   */
  private pendingPatient: Omit<CreatePatientRequest, 'userId'> | null = null;

  /** Pasos 1 a 3 con algo escrito desde la última vez que se guardaron. */
  private readonly editedSteps = signal<readonly number[]>([]);
  private readonly dentalExamStep = viewChild<StepOdontogramComponent>('dentalExamStep');
  /** Los pasos que perderían algo si se sale ahora. El examen dental lo sabe él mismo: ahí se marca con toques, no escribiendo. */
  private readonly unsavedSteps = computed(() =>
    this.dentalExamStep()?.hasUnsavedChanges() ? [...this.editedSteps(), 4] : this.editedSteps(),
  );

  protected readonly isEditMode = computed(() => !!this.existingPatientId());
  /** Se entró directo al examen dental (nuevo diagnóstico o corrección): no se tocó el resto de la ficha. */
  protected readonly onlyDentalExam = computed(() => this.isEditMode() && this.startStep() === 4);
  protected readonly wizardTitle = computed(() => {
    if (!this.isEditMode()) {
      return 'Registro de nuevo paciente';
    }
    if (this.startStep() === 4) {
      return this.examMode() === 'new' ? 'Nuevo diagnóstico' : 'Corregir diagnóstico';
    }
    if (this.startStep() === 1) {
      return 'Registrar diagnóstico';
    }
    return 'Completar historial clínico';
  });

  protected readonly diagnosisCatalog = signal<DiagnosisCategory[]>([]);
  /** Los que más usa el doctor — atajo "Frecuentes" del selector de diagnóstico (CLI-118); vacío si falla. */
  protected readonly frequentDiagnosisCodes = toSignal(
    this.diagnosesService.getFrequentCodes().pipe(catchError(() => of([] as string[]))),
    { initialValue: [] as string[] },
  );
  protected readonly medicalConditionsCatalog = signal<MedicalCondition[]>([]);
  /** Sugerencias de lugar de nacimiento, zona y ciudad para el paso 1 (CLI-178). */
  protected readonly fieldOptions = signal<PatientFieldOptions>(EMPTY_FIELD_OPTIONS);
  protected readonly currentDentalExam = signal<DentalExam | null>(null);
  protected readonly dentalExamVersions = signal<DentalExamVersionSummary[]>([]);

  constructor() {
    effect(() => {
      const existingId = this.existingPatientId();
      if (existingId) {
        this.patientId.set(existingId);
        void this.loadDentalExam(existingId);
        if (this.resume()) {
          // El paso sale de lo guardado: hasta saberlo no se monta ninguno.
          this.resuming.set(true);
          void this.resumeRecord(existingId);
          return;
        }
        this.currentStep.set(this.startStep());
        // Directo, sin esperar al efecto de abajo: así el paso 1 no se monta de
        // pasada (ni un instante) cuando se abre en otro paso, sin importar el
        // orden en que corran los efectos.
        this.visitedSteps.set([this.startStep()]);
        if (this.startStep() < 4) {
          void this.loadSavedRecord(existingId);
        }
      }
    }, { allowSignalWrites: true });
    // Después del efecto de arriba: al editar un paciente existente el primer
    // paso visible es startStep, y el paso 1 no debe montarse de pasada.
    effect(() => {
      if (this.resuming()) { return; }
      const step = this.currentStep();
      this.visitedSteps.update((visited) => (visited.includes(step) ? visited : [...visited, step]));
    });
    // El asistente guardó otra versión del diagnóstico con esta pantalla
    // abierta detrás del chat: se vuelve a leer el vigente, y el paso decide
    // si lo muestra o le pregunta al doctor (tiene cambios sin guardar).
    onAssistantAction(changesDiagnosis, () => {
      const existingId = this.existingPatientId();
      if (existingId) {
        void this.loadDentalExam(existingId);
      }
    });
  }

  ngOnInit(): void {
    void this.loadDiagnosisCatalog();
    void this.loadMedicalConditionsCatalog();
    void this.loadFieldOptions();
  }

  private async loadFieldOptions(): Promise<void> {
    try {
      this.fieldOptions.set(await firstValueFrom(this.patientsService.getFieldOptions()));
    } catch {
      // no-op: los campos funcionan igual, solo que sin sugerencias
    }
  }

  private async loadDiagnosisCatalog(): Promise<void> {
    try {
      const catalog = await firstValueFrom(this.diagnosesService.getCatalog());
      this.diagnosisCatalog.set(catalog);
    } catch {
      // no-op: el step 5 arranca con el catálogo vacío (el select queda sin opciones)
    }
  }

  private async loadMedicalConditionsCatalog(): Promise<void> {
    try {
      const catalog = await firstValueFrom(this.medicalConditionsService.getCatalog());
      this.medicalConditionsCatalog.set(catalog);
    } catch {
      // no-op: el paso 2 arranca sin checkboxes de condiciones si el catálogo no carga
    }
  }

  private async loadDentalExam(patientId: string): Promise<void> {
    try {
      const [current, versions] = await Promise.all([
        firstValueFrom(this.patientsService.getCurrentDentalExam(patientId)),
        firstValueFrom(this.patientsService.getDentalExamVersions(patientId)),
      ]);
      this.currentDentalExam.set(current);
      this.dentalExamVersions.set(versions);
    } catch {
      // no-op: el step 5 arranca sin examen previo (paciente sin diagnóstico aún)
    }
  }

  /** Historial, higiene y examen clínico guardados; cada uno queda en null si no está o si falla. */
  private async loadSavedRecord(patientId: string): Promise<void> {
    const orNull = <T>(source: Observable<T | null>) =>
      firstValueFrom(source.pipe(catchError(() => of(null))));
    const [history, hygiene, clinicalExam] = await Promise.all([
      orNull(this.patientsService.getMedicalHistory(patientId)),
      orNull(this.patientsService.getHygieneHabits(patientId)),
      orNull(this.patientsService.getLatestClinicalExam(patientId)),
    ]);
    this.savedMedicalHistory.set(history);
    this.savedHygieneHabits.set(hygiene);
    this.savedClinicalExam.set(clinicalExam);
  }

  /**
   * CLI-269: la ficha nueva se guarda al llegar al paso 3, y ese paso al
   * llegar al 4. Si el doctor sale a la mitad, al volver retoma en el primer
   * paso incompleto. Si no se pudo leer nada, el paso 1, como antes.
   */
  private async resumeRecord(patientId: string): Promise<void> {
    await this.loadSavedRecord(patientId);
    let step = 1;
    if (this.savedMedicalHistory() && this.savedHygieneHabits() && this.savedClinicalExam()) {
      step = 4;
    } else if (this.savedMedicalHistory()) {
      step = 3;
    } else if (this.savedHygieneHabits() || this.savedClinicalExam()) {
      step = 2;
    }
    this.currentStep.set(step);
    this.visitedSteps.set([step]);
    this.resuming.set(false);
  }

  /**
   * class-validator devuelve el 400 como `{ message: string | string[], ... }`
   * (un string por regla que falló). Antes los 5 `catch` se comían ese detalle
   * y mostraban siempre el mismo mensaje genérico, incluso para un DNI
   * duplicado (409) o una fecha futura (400) — ahora se muestra lo que mandó
   * el backend, y solo se cae al genérico si la respuesta no trae nada usable.
   */
  private extractErrorMessage(err: unknown, fallback: string): string {
    return backendMessage(err) ?? fallback;
  }

  protected onCancel(): void {
    this.cancelled.emit();
  }

  protected markEdited(step: number): void {
    this.editedSteps.update((steps) => (steps.includes(step) ? steps : [...steps, step].sort((a, b) => a - b)));
  }

  private markSaved(step: number): void {
    this.editedSteps.update((steps) => steps.filter((edited) => edited !== step));
  }

  hasUnsavedChanges(): boolean {
    return this.unsavedSteps().length > 0;
  }

  /** Con la ficha ya guardada, el aviso nombra solo el paso que se pierde. */
  unsavedChangesMessage(): string {
    if (!this.patientId() || this.onlyDentalExam()) {
      return UNSAVED_CHANGES_MESSAGE;
    }
    const steps = this.unsavedSteps().map((step) => `«${STEPS[step - 1].label}»`).join(', ');
    return `La ficha ya está guardada. Si sales, solo se pierde lo que no guardaste en ${steps}. ¿Salir de todos modos?`;
  }

  protected async onStep1Submit(data: Omit<CreatePatientRequest, 'userId'>): Promise<void> {
    const existingId = this.patientId();
    if (!existingId) {
      // Paciente nuevo: todavía no se crea (CLI-182), se guarda al pasar al paso 3.
      this.pendingPatient = data;
      this.markEdited(1);
      this.error.set(null);
      this.currentStep.set(2);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    try {
      const patient = await firstValueFrom(this.patientsService.updatePatient(existingId, data));
      this.patientId.set(patient.id);
      this.markSaved(1);
      this.currentStep.set(2);
    } catch (err) {
      this.error.set(this.extractErrorMessage(err, 'Error al guardar los datos del paciente. Intente nuevamente.'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Al pasar al paso 3 la ficha nueva queda creada: primero el paciente, después sus antecedentes. */
  protected async onStep2Submit(data: CreateMedicalHistoryRequest): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    try {
      await this.createPendingPatient();
      const id = this.patientId();
      if (!id) { return; }
      await firstValueFrom(this.patientsService.createMedicalHistory(id, data));
      this.markSaved(2);
      this.currentStep.set(3);
    } catch (err) {
      this.error.set(this.extractErrorMessage(err, 'Error al guardar el historial médico. Intente nuevamente.'));
    } finally {
      this.loading.set(false);
    }
  }

  /** "Higiene bucal" (CLI-40) manda dos POST — el paso fusiona dos pasos viejos, el backend no cambió. */
  protected async onStep3Submit(data: OralHygieneSubmit): Promise<void> {
    const id = this.patientId();
    if (!id) { return; }
    this.loading.set(true);
    this.error.set(null);
    try {
      await Promise.all([
        firstValueFrom(this.patientsService.createHygieneHabits(id, data.hygieneHabits)),
        firstValueFrom(this.patientsService.createClinicalExam(id, data.clinicalExam)),
      ]);
      this.markSaved(3);
      this.currentStep.set(4);
    } catch (err) {
      this.error.set(this.extractErrorMessage(err, 'Error al guardar la higiene bucal. Intente nuevamente.'));
    } finally {
      this.loading.set(false);
    }
  }

  /**
   * Crea el paciente nuevo con los datos del paso 1 (CLI-182). Se da por hecho
   * apenas se guarda: si después fallan los antecedentes, reintentar no lo
   * duplica. Si no se pudo crear, deja el motivo a la vista y sigue sin id.
   */
  private async createPendingPatient(): Promise<void> {
    if (this.patientId() || !this.pendingPatient) { return; }
    const userId = this.userId();
    try {
      const patient = await firstValueFrom(
        this.patientsService.createPatient({ ...this.pendingPatient, ...(userId && { userId }) }),
      );
      this.patientId.set(patient.id);
      this.pendingPatient = null;
      this.markSaved(1);
      this.patientCreated.emit(patient.id);
    } catch (err) {
      // Un rechazo del backend (documento, teléfono o correo repetido, un dato
      // inválido) se corrige en el paso 1; un error de red se reintenta aquí.
      if (isClientError(err)) {
        this.currentStep.set(1);
      }
      this.error.set(this.extractErrorMessage(err, 'Error al guardar los datos del paciente. Intente nuevamente.'));
    }
  }

  protected async onStep4Submit(data: CreateDentalExamRequest): Promise<void> {
    const id = this.patientId();
    if (!id) { return; }
    this.loading.set(true);
    this.error.set(null);
    try {
      await firstValueFrom(this.patientsService.createDentalExam(id, data));
      this.done.set(true);
    } catch (err) {
      this.error.set(this.extractErrorMessage(err, 'Error al guardar el examen dental. Intente nuevamente.'));
    } finally {
      this.loading.set(false);
    }
  }

  protected goBack(): void {
    const step = this.currentStep();
    if (step > 1) { this.currentStep.set(step - 1); }
  }

  protected onFinish(): void {
    this.wizardComplete.emit(this.patientId());
  }
}
