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
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, of } from 'rxjs';
import { FormsModule } from '@angular/forms';
import {
  changesPatientAccount,
  changesTreatments,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { QuotesService } from '../../services/quotes.service';
import { TreatmentsService } from '../../../treatments/services/treatments.service';
import type { Quote, QuoteItem } from '../../models/quote.model';
import { linePerformedAt } from '../../utils/quote-lines';
import type { ToothProcedure, Treatment } from '../../../treatments/models/treatment.model';
import { applicationTypeAllowsQuantity } from '../../../../shared/constants/dental-chart.constants';
import {
  TreatmentScopePickerComponent,
  type TreatmentScopeSelection,
} from '../../../treatments/components/treatment-scope-picker/treatment-scope-picker';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PatientsService } from '../../../patients/services/patients.service';
import { DiagnosesService } from '../../../diagnoses/services/diagnoses.service';
import type { DentalExam } from '../../../patients/models/dental-exam.model';
import type { DiagnosisCategory } from '../../../diagnoses/models/diagnosis.model';
import { patientOdontogram } from '../../../../shared/utils/patient-odontogram.util';

/** El presupuesto que se sigue armando: pendiente o con pago parcial. */
function isOpen(quote: Quote): boolean {
  return quote.status === 'pending' || quote.status === 'partially_paid';
}

interface GroupedItem {
  readonly key: string;
  readonly firstItemId: string;
  readonly toothNumbers: number[];
  readonly treatmentId: string;
  readonly treatmentName: string;
  /** Siempre en Bs. — quote_items.unit_price ya viene convertido (ver D13 del plan de CLI-16). */
  readonly total: number;
  readonly currency: string;
  readonly exchangeRate: number | null;
  /** CLI-228: cuándo se realizó (todas sus filas); null = por realizar. */
  readonly performedAt: string | null;
}

@Component({
  selector: 'app-quote-builder',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, DatePipe, DecimalPipe, FormsModule, TreatmentScopePickerComponent],
  templateUrl: './quote-builder.html',
  styleUrl: './quote-builder.scss',
})
export class QuoteBuilderComponent {
  private readonly quotesService = inject(QuotesService);
  private readonly treatmentsService = inject(TreatmentsService);
  private readonly patientsService = inject(PatientsService);
  private readonly diagnosesService = inject(DiagnosesService);

  readonly patientId = input.required<string>();
  readonly patientName = input<string | null>(null);
  readonly backLabel = input('Volver a la lista');
  readonly closed = output<void>();

  private readonly scopePicker = viewChild(TreatmentScopePickerComponent);

  protected readonly treatments = toSignal(
    this.treatmentsService.getAll(),
    { initialValue: [] as Treatment[] },
  );

  /** "Frecuentes" del catálogo (CLI-118); si falla, el catálogo sigue andando sin esa sección. */
  protected readonly frequentIds = toSignal(
    this.treatmentsService.getFrequentIds().pipe(catchError(() => of([] as string[]))),
    { initialValue: [] as string[] },
  );

  // CLI-256: el odontograma del presupuesto es el mismo que el de
  // diagnóstico y tratamientos, con el diagnóstico vigente del paciente y lo
  // que ya se le hizo. Si algo falla, el odontograma queda sin pintar y el
  // presupuesto se arma igual.
  private readonly diagnosisCatalog = toSignal(
    this.diagnosesService.getCatalog().pipe(catchError(() => of([] as DiagnosisCategory[]))),
    { initialValue: [] as DiagnosisCategory[] },
  );
  private readonly currentExam = signal<DentalExam | null>(null);
  private readonly procedures = signal<ToothProcedure[]>([]);

  protected readonly odontogram = computed(() =>
    patientOdontogram(this.diagnosisCatalog(), this.currentExam()?.findings ?? [], this.procedures()),
  );

  protected readonly quote = signal<Quote | null>(null);
  protected readonly loading = signal(true);
  protected readonly loadError = signal(false);
  protected readonly saving = signal(false);
  protected readonly removingItemId = signal<string | null>(null);
  protected readonly formError = signal<string | null>(null);

  protected readonly currentSelection = signal<TreatmentScopeSelection | null>(null);
  protected readonly customPrice = signal<number | null>(null);
  protected readonly quantity = signal(1);

  protected readonly sharing = signal(false);
  protected readonly shareError = signal<string | null>(null);

  protected readonly groupedItems = computed<GroupedItem[]>(() => {
    const items = this.quote()?.items ?? [];
    const groups = new Map<string, QuoteItem[]>();
    const order: string[] = [];
    for (const item of items) {
      const key = item.applicationGroupId ?? item.id;
      if (!groups.has(key)) {
        groups.set(key, []);
        order.push(key);
      }
      groups.get(key)!.push(item);
    }
    return order.map((key) => {
      const rows = groups.get(key)!;
      const first = rows[0];
      return {
        key,
        firstItemId: first.id,
        toothNumbers: rows
          .map((r) => r.toothNumber)
          .filter((n): n is number => n !== null),
        treatmentId: first.treatmentId,
        treatmentName: first.treatmentName,
        // CLI-45: todas las filas de un grupo reportan el mismo subtotal (el
        // del grupo) — ya no hay que sumarlas, alcanza con tomar cualquiera.
        total: first.subtotal,
        currency: first.currency,
        exchangeRate: first.exchangeRate,
        performedAt: linePerformedAt(rows),
      };
    });
  });

  constructor() {
    effect(() => {
      const patientId = this.patientId();
      if (!patientId) { return; }
      this.loadOrCreateQuote(patientId);
      this.patientsService.getCurrentDentalExam(patientId).subscribe({
        next: (exam) => this.currentExam.set(exam),
        error: () => this.currentExam.set(null),
      });
      this.treatmentsService.getToothProcedures(patientId).subscribe({
        next: (procedures) => this.procedures.set(procedures),
        error: () => this.procedures.set([]),
      });
    }, { allowSignalWrites: true });
    onAssistantAction(changesPatientAccount, (kind) => this.refreshFromAssistant(kind));
  }

  /**
   * El asistente cambió este presupuesto desde el chat (o registró un
   * tratamiento, que lo cumple o se le suma): se trae lo de ahora sin tapar la
   * pantalla ni perder lo que el doctor tenga elegido. Si falla, queda lo que
   * se veía.
   */
  private refreshFromAssistant(kind: string): void {
    const patientId = this.patientId();
    const current = () => patientId === this.patientId();
    const seen = this.quote();
    this.quotesService.getByPatient(patientId).subscribe({
      next: (quotes) => {
        // Si mientras tanto el doctor agregó o quitó algo aquí mismo, lo suyo es más nuevo.
        if (!current() || this.quote() !== seen) { return; }
        const open = quotes.find(isOpen);
        if (open) {
          this.quote.set(open);
          this.loadError.set(false);
        } else {
          // El que estaba abierto se terminó de pagar: lo que sigue va a uno
          // nuevo, igual que al entrar a esta pantalla.
          this.loadOrCreateQuote(patientId);
        }
      },
      error: () => undefined,
    });
    if (changesTreatments(kind)) {
      this.treatmentsService.getToothProcedures(patientId).subscribe({
        next: (procedures) => {
          if (current()) {
            this.procedures.set(procedures);
          }
        },
        error: () => undefined,
      });
    }
  }

  private loadOrCreateQuote(patientId: string): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.quotesService.getByPatient(patientId).subscribe({
      next: (quotes) => {
        const open = quotes.find(isOpen);
        if (open) {
          this.quote.set(open);
          this.loading.set(false);
          return;
        }
        this.quotesService.createForPatient(patientId).subscribe({
          next: (created) => {
            this.quote.set(created);
            this.loading.set(false);
          },
          error: () => {
            this.loadError.set(true);
            this.loading.set(false);
          },
        });
      },
      error: () => {
        this.loadError.set(true);
        this.loading.set(false);
      },
    });
  }

  protected onSelectionChange(sel: TreatmentScopeSelection | null): void {
    this.currentSelection.set(sel);
    this.formError.set(null);
    this.customPrice.set(null);
    this.quantity.set(1);
  }

  /** El monto en USD original de la línea, reconstruido desde el tipo de cambio aplicado — line.total ya está en Bs. (D13). */
  protected getUsdEquivalent(line: GroupedItem): number | null {
    if (line.currency !== 'USD' || !line.exchangeRate) { return null; }
    return line.total / line.exchangeRate;
  }

  protected async onAddItem(): Promise<void> {
    const sel = this.currentSelection();
    const quote = this.quote();
    if (!sel || !quote) { return; }

    this.saving.set(true);
    this.formError.set(null);

    try {
      const updated = await new Promise<Quote>((resolve, reject) => {
        this.quotesService.addItem(quote.id, {
          treatmentId: sel.treatment.id,
          toothNumbers: sel.toothNumbers,
          customPrice: this.customPrice() ?? undefined,
          quantity: applicationTypeAllowsQuantity(sel.treatment.applicationType)
            ? this.quantity()
            : undefined,
        }).subscribe({ next: resolve, error: reject });
      });

      this.quote.set(updated);
      this.currentSelection.set(null);
      this.customPrice.set(null);
      this.quantity.set(1);
      this.scopePicker()?.reset();
    } catch {
      this.formError.set('No se pudo agregar la línea. Verifica los datos e intenta de nuevo.');
    } finally {
      this.saving.set(false);
    }
  }

  protected async onRemoveItem(itemId: string): Promise<void> {
    const quote = this.quote();
    if (!quote) { return; }

    this.removingItemId.set(itemId);
    try {
      const updated = await new Promise<Quote>((resolve, reject) => {
        this.quotesService.removeItem(quote.id, itemId).subscribe({ next: resolve, error: reject });
      });
      this.quote.set(updated);
    } catch (error: unknown) {
      // 409 (CLI-226): lo que ya se realizó no se quita del presupuesto.
      this.formError.set(
        error instanceof HttpErrorResponse && error.status === 409
          ? 'Este tratamiento ya se realizó: no se puede quitar del presupuesto.'
          : 'No se pudo eliminar la línea. Intenta de nuevo.',
      );
    } finally {
      this.removingItemId.set(null);
    }
  }

  /** "Guardar y compartir" (CLI-156): desde acá el paciente lo ve en su panel. */
  protected async onShare(): Promise<void> {
    const quote = this.quote();
    if (!quote) { return; }

    this.sharing.set(true);
    this.shareError.set(null);
    try {
      const updated = await new Promise<Quote>((resolve, reject) => {
        this.quotesService.share(quote.id).subscribe({ next: resolve, error: reject });
      });
      this.quote.set(updated);
    } catch {
      this.shareError.set('No se pudo compartir el presupuesto. Intenta de nuevo.');
    } finally {
      this.sharing.set(false);
    }
  }

  protected onClose(): void {
    this.closed.emit();
  }

  protected allowsQuantity(treatment: Treatment): boolean {
    return applicationTypeAllowsQuantity(treatment.applicationType);
  }
}
