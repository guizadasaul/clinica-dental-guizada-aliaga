import {
  Component,
  ChangeDetectionStrategy,
  inject,
  input,
  output,
  signal,
  effect,
} from '@angular/core';
import { DatePipe } from '@angular/common';
import { firstValueFrom } from 'rxjs';
import { PatientsService } from '../../services/patients.service';
import type { Patient, MedicalHistory, HygieneHabits, ClinicalExam } from '../../models/patient.model';
import type { DentalExam, DentalExamVersionSummary } from '../../models/dental-exam.model';
import { BRUSHING_FREQUENCY_LABELS } from '../patient-wizard/steps/step-oral-hygiene/step-oral-hygiene';
import type { BrushingFrequency } from '../../../../shared/validation/clinical-options';
import { DentalExamHistoryComponent } from '../dental-exam-history/dental-exam-history';
import { formatPhone } from '../../../../shared/validation/phone.validator';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import {
  changesClinicalRecord,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';

const HYGIENE_HABIT_LABELS: { key: keyof HygieneHabits; label: string }[] = [
  { key: 'usesToothbrush', label: 'Usa cepillo dental' },
  { key: 'usesDentalFloss', label: 'Usa hilo dental' },
  { key: 'usesToothpick', label: 'Usa palillo' },
  { key: 'brushesTongue', label: 'Cepilla la lengua' },
  { key: 'usesMouthwash', label: 'Usa enjuague bucal' },
];

const CLINICAL_FINDING_LABELS: { key: keyof ClinicalExam; label: string }[] = [
  { key: 'tartar', label: 'Sarro / Tártaro' },
  { key: 'saburra', label: 'Saburra' },
  { key: 'bacterialPlaque', label: 'Placa bacteriana' },
  { key: 'halitosis', label: 'Halitosis' },
];

/** Resumen de solo lectura de la ficha completa de un paciente (CLI-40) —
 * a diferencia del wizard, no permite editar nada ni dispara ningún guardado. */
@Component({
  selector: 'app-clinical-record-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, DatePipe, DentalExamHistoryComponent],
  templateUrl: './clinical-record-view.html',
  styleUrl: './clinical-record-view.scss',
})
export class ClinicalRecordViewComponent {
  private readonly patientsService = inject(PatientsService);

  readonly patient = input.required<Patient>();
  /** Dentro de la ficha del paciente: sin encabezado propio ni "volver". */
  readonly embedded = input(false);
  readonly backLabel = input('Volver a la lista');
  readonly closed = output<void>();

  protected readonly hygieneHabitLabels = HYGIENE_HABIT_LABELS;
  protected readonly clinicalFindingLabels = CLINICAL_FINDING_LABELS;

  protected readonly medicalHistory = signal<MedicalHistory | null>(null);
  protected readonly hygieneHabits = signal<HygieneHabits | null>(null);
  protected readonly clinicalExam = signal<ClinicalExam | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal(false);

  // ── Exámenes dentales (CLI-108): la lista y el visor viven en DentalExamHistoryComponent (CLI-114) ─
  protected readonly examVersions = signal<DentalExamVersionSummary[]>([]);
  protected readonly currentExam = signal<DentalExam | null>(null);

  private loadedForId: string | null = null;

  constructor() {
    effect(() => {
      const p = this.patient();
      if (!p || this.loadedForId === p.id) { return; }
      this.loadedForId = p.id;
      void this.load(p.id);
    }, { allowSignalWrites: true });
    // El asistente cambió los antecedentes o el diagnóstico con esta ficha
    // abierta detrás del chat: se vuelve a leer, sin esperar a que recarguen.
    onAssistantAction(changesClinicalRecord, () => {
      if (this.loadedForId) {
        void this.load(this.loadedForId, { quiet: true });
      }
    });
  }

  /**
   * `quiet`: lo que ya se ve sigue a la vista mientras llega lo nuevo, y si
   * la relectura falla se queda como estaba en vez de pasar a un error.
   */
  private async load(patientId: string, { quiet = false } = {}): Promise<void> {
    if (!quiet) {
      this.loading.set(true);
      this.loadError.set(false);
    }
    try {
      const [medicalHistory, hygieneHabits, clinicalExam, currentExam, versions] = await Promise.all([
        firstValueFrom(this.patientsService.getMedicalHistory(patientId)),
        firstValueFrom(this.patientsService.getHygieneHabits(patientId)),
        firstValueFrom(this.patientsService.getLatestClinicalExam(patientId)),
        firstValueFrom(this.patientsService.getCurrentDentalExam(patientId)),
        firstValueFrom(this.patientsService.getDentalExamVersions(patientId)),
      ]);
      // Llegó tarde: mientras tanto se abrió la ficha de otro paciente.
      if (this.loadedForId !== patientId) {
        return;
      }
      this.medicalHistory.set(medicalHistory);
      this.hygieneHabits.set(hygieneHabits);
      this.clinicalExam.set(clinicalExam);
      this.examVersions.set(versions);
      this.currentExam.set(currentExam);
    } catch {
      if (!quiet) {
        this.loadError.set(true);
      }
    } finally {
      this.loading.set(false);
    }
  }

  protected fullName(p: Patient): string {
    return `${p.firstName} ${p.lastNamePaternal}${p.lastNameMaternal ? ' ' + p.lastNameMaternal : ''}`;
  }

  private static readonly DOCUMENT_TYPE_LABELS: Record<string, string> = {
    ci: 'CI',
    pasaporte: 'Pasaporte',
    nit: 'NIT',
  };

  /** (documentType, dni) es el par único real (CLI-54) — se muestran juntos. */
  protected documentLabel(p: Patient): string {
    if (!p.dni) { return '—'; }
    const typeLabel = p.documentType
      ? (ClinicalRecordViewComponent.DOCUMENT_TYPE_LABELS[p.documentType] ?? p.documentType)
      : null;
    return typeLabel ? `${typeLabel} ${p.dni}` : p.dni;
  }

  protected phoneLabel(phone: string | null): string {
    return formatPhone(phone) ?? '—';
  }

  protected emergencyContactLabel(p: Patient): string {
    const name = [p.emergencyContactFirstName, p.emergencyContactLastName].filter(Boolean).join(' ');
    const relationship = p.emergencyContactRelationship;
    return name ? (relationship ? `${name} (${relationship})` : name) : '—';
  }

  protected brushingFrequencyLabel(value: string | null): string {
    if (!value) { return ''; }
    return BRUSHING_FREQUENCY_LABELS[value as BrushingFrequency] ?? value;
  }

  protected anesthesiaReactionsLabel(value: boolean | null): string {
    if (value === true) { return 'Sí'; }
    if (value === false) { return 'No'; }
    return 'No sabe';
  }

  /** Derivado por el backend (CLI-50) — nunca se interpreta a ojo acá. */
  protected gestationTrimesterLabel(trimester: 1 | 2 | 3 | null): string {
    const ORDINALS = { 1: '1er', 2: '2do', 3: '3er' } as const;
    return trimester === null ? '' : `${ORDINALS[trimester]} trimestre`;
  }

  protected onClose(): void {
    this.closed.emit();
  }
}
