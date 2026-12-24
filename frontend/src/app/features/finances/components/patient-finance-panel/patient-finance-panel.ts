import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import {
  changesPatientAccount,
  onAssistantAction,
} from '../../../chatbot/services/chat-action-events.service';
import { FinancesService } from '../../services/finances.service';
import type { PatientFinanceDetail } from '../../models/finance.model';
import type { Quote } from '../../../quotes/models/quote.model';
import { paymentMethodLabel } from '../../../quotes/utils/quote-lines';
import { ReceiptDialogComponent } from '../../../receipts/components/receipt-dialog/receipt-dialog';
import { RegisterPaymentComponent } from '../register-payment/register-payment';

/** El pago recién registrado: el aviso queda a la vista para imprimir su recibo. */
interface RegisteredPayment {
  readonly id: string;
  readonly amount: number;
  readonly receiptNumber: string;
}

type DetailState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; detail: PatientFinanceDetail };

/**
 * Lo que debe un paciente y sus pagos (CLI-160, CLI-262, CLI-265): los
 * totales sumando sus presupuestos, "Cobrar", cada tratamiento con lo pagado
 * y lo pendiente, y los pagos. Es el mismo bloque en Finanzas y en la ficha
 * del paciente.
 */
@Component({
  selector: 'app-patient-finance-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, DatePipe, RouterLink, RegisterPaymentComponent, ReceiptDialogComponent],
  templateUrl: './patient-finance-panel.html',
  styleUrl: './patient-finance-panel.scss',
})
export class PatientFinancePanelComponent {
  private readonly financesService = inject(FinancesService);

  readonly patientId = input.required<string>();
  /** En Finanzas: el nombre arriba y un enlace a la ficha. En la ficha eso ya está. */
  readonly showHeader = input(false);
  /** Se registró un pago: el saldo cambió. */
  readonly paid = output<void>();
  /** El saldo total, cada vez que se carga o cambia (la ficha lo muestra arriba). */
  readonly balanceChange = output<number>();

  protected readonly state = signal<DetailState>({ status: 'loading' });
  /** El presupuesto al que se le está registrando un pago; null sin el panel abierto. */
  protected readonly payingQuoteId = signal<string | null>(null);

  protected readonly registered = signal<RegisteredPayment | null>(null);
  /** El recibo abierto; `print` abre la impresión apenas está listo. */
  protected readonly openReceipt = signal<{ paymentId: string; print: boolean } | null>(null);

  /** Lecturas pedidas hasta ahora: solo se aplica la respuesta de la última. */
  private reads = 0;
  /** El asistente cambió algo con el registro de pago abierto: se trae al cerrarlo. */
  private refreshOwed = false;

  protected readonly detail = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.detail : null;
  });

  /** CLI-265: sus presupuestos, juntos; pagado uno, lo siguiente va a uno nuevo. */
  protected readonly quotes = computed(() => this.detail()?.quotes ?? []);

  protected readonly totals = computed(() => {
    const quotes = this.quotes();
    return {
      total: quotes.reduce((sum, q) => sum + q.totalAmount, 0),
      paid: quotes.reduce((sum, q) => sum + q.totalPaid, 0),
      balance: quotes.reduce((sum, q) => sum + q.balance, 0),
    };
  });

  /** Los presupuestos con saldo: cada pago se registra sobre uno de ellos. */
  protected readonly payableQuotes = computed(() => this.quotes().filter((q) => q.balance > 0));

  protected readonly payingQuote = computed(
    () => this.quotes().find((q) => q.id === this.payingQuoteId()) ?? null,
  );

  /** CLI-262: cada tratamiento con lo pagado y lo pendiente, como lo calcula el API. */
  protected readonly lines = computed(() => this.quotes().flatMap((q) => q.lines));

  /** Los pagos de cada presupuesto, juntos, más recientes primero. */
  protected readonly payments = computed(() =>
    this.quotes()
      .flatMap((q) => q.payments)
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)),
  );

  protected readonly methodLabel = paymentMethodLabel;

  /** "Cobrar" desde afuera (la ficha): abre el registro de pago si hay un solo presupuesto con saldo. */
  startPaying(): void {
    const payable = this.payableQuotes();
    if (payable.length === 1) {
      this.startPayment(payable[0].id);
    }
  }

  protected startPayment(quoteId: string): void {
    this.registered.set(null);
    this.payingQuoteId.set(quoteId);
  }

  constructor() {
    effect(() => {
      const id = this.patientId();
      untracked(() => this.load(id));
    });
    effect(() => {
      if (this.detail()) {
        const balance = this.totals().balance;
        untracked(() => this.balanceChange.emit(balance));
      }
    });
    onAssistantAction(changesPatientAccount, () => this.refresh());
  }

  /**
   * El asistente cobró, registró un tratamiento o cambió el presupuesto desde
   * el chat: se traen los datos de ahora sin pasar por «cargando» ni cerrar el
   * recibo abierto. A quien está registrando un pago no se le cambia la lista
   * ni lo que tiene marcado: se actualiza cuando cierra el registro.
   */
  private refresh(): void {
    if (this.payingQuoteId() !== null) {
      this.refreshOwed = true;
      return;
    }
    this.refreshOwed = false;
    this.read(this.patientId());
  }

  protected load(patientId = this.patientId()): void {
    this.payingQuoteId.set(null);
    this.registered.set(null);
    this.openReceipt.set(null);
    this.refreshOwed = false;
    this.state.set({ status: 'loading' });
    this.read(patientId);
  }

  /**
   * Pide el detalle. Solo se aplica la respuesta de la última lectura pedida,
   * y un error se muestra únicamente si todavía no había nada que mostrar: si
   * falla una actualización, queda lo que se veía.
   */
  private read(patientId: string): void {
    const read = ++this.reads;
    this.financesService.getPatientDetail(patientId).subscribe({
      next: (detail) => {
        if (read === this.reads) {
          this.state.set({ status: 'ready', detail });
        }
      },
      error: () => {
        if (read === this.reads && this.state().status === 'loading') {
          this.state.set({ status: 'error' });
        }
      },
    });
  }

  protected closePayment(): void {
    this.payingQuoteId.set(null);
    this.refreshIfOwed();
  }

  private refreshIfOwed(): void {
    if (this.refreshOwed) {
      this.refresh();
    }
  }

  protected onPaid(quote: Quote): void {
    const detail = this.detail();
    if (!detail) {
      return;
    }
    const before = detail.quotes.find((q) => q.id === quote.id);
    const known = new Set(before?.payments.map((p) => p.id));
    const quotes = detail.quotes.map((q) => (q.id === quote.id ? quote : q));
    // Una lectura pedida antes de este pago ya no vale: mostraría la deuda vieja.
    this.reads++;
    this.state.set({ status: 'ready', detail: { ...detail, quotes } });
    this.payingQuoteId.set(null);
    this.registered.set(quote.payments.find((p) => !known.has(p.id)) ?? null);
    this.paid.emit();
    this.refreshIfOwed();
  }
}
