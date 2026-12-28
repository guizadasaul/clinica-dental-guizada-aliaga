import {
  afterNextRender,
  Component,
  ChangeDetectionStrategy,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  LOCALE_ID,
  output,
  signal,
} from '@angular/core';
import { DecimalPipe, formatNumber } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { QuotesService } from '../../../quotes/services/quotes.service';
import type { Quote, QuoteLine } from '../../../quotes/models/quote.model';
import { FinancesService } from '../../services/finances.service';
import type { QrCharge } from '../../models/finance.model';
import type { ChargeLineRequest } from '../../../quotes/models/quote.request';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { parseAmount } from '../../../../shared/utils/money.util';

type PaymentMode = 'cash' | 'qr';

/** Un tratamiento con saldo y lo que se va a cobrar de él. */
interface ChargeRow {
  readonly line: QuoteLine;
  readonly checked: boolean;
  /** Lo que dice el campo; empieza con el saldo completo. */
  readonly text: string;
  /** El monto entendido; null si no se puede cobrar así. */
  readonly amount: number | null;
  /** Lo que quedaría debiendo de este tratamiento. */
  readonly remaining: number;
  readonly error: string | null;
}

const toCents = (bs: number) => Math.round(bs * 100);

/** Lo que dice la API cuando no acepta el cobro (otro pago cambió el saldo). */
function rejection(err: unknown): string | null {
  return err instanceof HttpErrorResponse && err.status === 422 ? apiMessage(err) : null;
}

/**
 * Registrar un pago del presupuesto (CLI-160): efectivo, o QR BANECO con un
 * botón "Verificar pago" que consulta al banco una sola vez — sin polling.
 * Desde CLI-261 se eligen los tratamientos que se pagan y el pago queda
 * asignado a ellos. Cada uno empieza por el saldo completo; si el paciente deja
 * solo una parte, se baja su monto.
 * Emite el presupuesto actualizado cuando el pago quedó registrado.
 */
@Component({
  selector: 'app-register-payment',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DecimalPipe, FormsModule],
  templateUrl: './register-payment.html',
  styleUrl: './register-payment.scss',
})
export class RegisterPaymentComponent {
  private readonly quotesService = inject(QuotesService);
  private readonly financesService = inject(FinancesService);
  private readonly locale = inject(LOCALE_ID);
  private readonly injector = inject(Injector);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly quoteId = input.required<string>();
  /** Los tratamientos del presupuesto con lo pagado y lo pendiente. */
  readonly lines = input.required<QuoteLine[]>();
  readonly paid = output<Quote>();
  readonly closed = output<void>();

  protected readonly mode = signal<PaymentMode>('cash');
  /** Los que todavía deben algo: los únicos que se pueden elegir. */
  protected readonly payable = computed(() => this.lines().filter((l) => l.pending > 0));
  /**
   * Empieza con lo ya realizado que se debe: lo común es cobrar lo que se
   * acaba de hacer. Lo que todavía no se hizo queda sin marcar; la casilla de arriba marca
   * de una lo pendiente.
   */
  protected readonly selected = linkedSignal<ReadonlySet<string>>(
    () => new Set(this.payable().filter((l) => l.performedAt).map((l) => l.key)),
  );
  /** Los montos escritos a mano, por tratamiento; sin tocar, es el saldo completo. */
  private readonly drafts = linkedSignal<QuoteLine[], ReadonlyMap<string, string>>({
    source: this.payable,
    computation: () => new Map(),
  });
  /** Campos de los que ya se salió (o se quiso cobrar): recién ahí se marca lo que falta. */
  private readonly touched = signal<ReadonlySet<string>>(new Set());
  protected readonly rows = computed<ChargeRow[]>(() =>
    this.payable().map((line) => {
      const text = this.drafts().get(line.key) ?? this.format(line.pending);
      const value = parseAmount(text);
      const cents = value === null ? 0 : toCents(value);
      const tooMuch = cents > toCents(line.pending);
      const valid = cents > 0 && !tooMuch;
      let error: string | null = null;
      if (tooMuch) {
        error = `Debe Bs. ${this.format(line.pending)}: no se puede cobrar más.`;
      } else if (!valid && this.touched().has(line.key)) {
        error = 'Escribe cuánto paga, por ejemplo 150.';
      }
      return {
        line,
        checked: this.selected().has(line.key),
        text,
        amount: valid ? cents / 100 : null,
        remaining: valid ? (toCents(line.pending) - cents) / 100 : 0,
        error,
      };
    }),
  );
  private readonly chosen = computed(() => this.rows().filter((row) => row.checked));
  protected readonly selectedTotal = computed(
    () => this.chosen().reduce((cents, row) => cents + toCents(row.amount ?? 0), 0) / 100,
  );
  protected readonly allSelected = computed(
    () => this.payable().length > 0 && this.payable().every((l) => this.selected().has(l.key)),
  );
  protected readonly notes = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** Aviso no bloqueante tras verificar (ej. "todavía no se pagó"). */
  protected readonly notice = signal<string | null>(null);
  protected readonly charge = signal<QrCharge | null>(null);

  protected setMode(mode: PaymentMode): void {
    if (this.charge()) { return; }
    this.mode.set(mode);
    this.error.set(null);
  }

  protected toggleLine(key: string): void {
    const next = new Set(this.selected());
    if (next.has(key)) {
      next.delete(key);
      this.resetAmount(key);
    } else {
      next.add(key);
    }
    this.selected.set(next);
    this.error.set(null);
  }

  protected toggleAll(): void {
    if (this.allSelected()) {
      this.selected.set(new Set());
      this.drafts.set(new Map());
      this.touched.set(new Set());
    } else {
      this.selected.set(new Set(this.payable().map((l) => l.key)));
    }
    this.error.set(null);
  }

  protected writeAmount(key: string, text: string): void {
    this.drafts.update((drafts) => new Map(drafts).set(key, text));
    this.error.set(null);
  }

  /**
   * Al salir del campo, el monto queda escrito como se entendió: "1250" →
   * "1,250.00". Lee la señal y no lo que pintó la plantilla, que puede ir un
   * paso atrás.
   */
  protected leaveAmount(key: string, input: HTMLInputElement): void {
    const value = parseAmount(this.drafts().get(key) ?? '');
    if (value !== null) {
      input.value = this.format(value);
      this.drafts.update((drafts) => new Map(drafts).set(key, input.value));
    }
    if (this.drafts().has(key)) {
      this.touched.update((touched) => new Set(touched).add(key));
    }
  }

  protected async onRegisterCash(): Promise<void> {
    const lines = this.linesToCharge();
    if (lines === null) { return; }
    await this.run(async () => {
      const quote = await firstValueFrom(
        this.quotesService.addPayment(this.quoteId(), {
          lines,
          paymentMethod: 'cash',
          notes: this.notes().trim() || undefined,
        }),
      );
      this.paid.emit(quote);
    }, 'No se pudo registrar el pago. Intenta de nuevo.');
  }

  protected async onGenerateQr(): Promise<void> {
    const lines = this.linesToCharge();
    if (lines === null) { return; }
    await this.run(async () => {
      this.charge.set(await firstValueFrom(this.financesService.createQrCharge(this.quoteId(), lines)));
    }, 'No se pudo generar el QR de BANECO. Intenta de nuevo en un momento.');
  }

  protected async onVerify(): Promise<void> {
    const charge = this.charge();
    if (!charge) { return; }
    this.notice.set(null);
    await this.run(async () => {
      const result = await firstValueFrom(this.financesService.verifyQrCharge(charge.chargeId));
      if (result.status === 'paid') {
        this.paid.emit(result.quote);
      } else if (result.status === 'cancelled') {
        this.charge.set(null);
        this.notice.set('El QR fue anulado. Genera uno nuevo para cobrar.');
      } else {
        this.notice.set('Todavía no llegó el pago. Cuando el paciente confirme en su app, verifica de nuevo.');
      }
    }, 'No se pudo consultar el pago en BANECO. Intenta de nuevo.');
  }

  protected async onCancelQr(): Promise<void> {
    const charge = this.charge();
    if (!charge) { return; }
    await this.run(async () => {
      const result = await firstValueFrom(this.financesService.cancelQrCharge(charge.chargeId));
      // CLI-220: si el paciente ya había pagado, no se anula: se registró el pago.
      if (result.status === 'paid') {
        this.paid.emit(result.quote);
        return;
      }
      this.charge.set(null);
      this.notice.set(null);
    }, 'No se pudo anular el QR. Intenta de nuevo en un momento.');
  }

  protected onClose(): void {
    this.closed.emit();
  }

  /** Lo elegido con su monto; null (y avisa) si no hay nada o algún monto no sirve. */
  private linesToCharge(): ChargeLineRequest[] | null {
    const chosen = this.chosen();
    if (chosen.length === 0) {
      this.error.set('Elige al menos un tratamiento.');
      return null;
    }
    const lines = chosen.flatMap(({ line, amount }) =>
      amount === null ? [] : [{ key: line.key, amount }],
    );
    if (lines.length === chosen.length) {
      return lines;
    }
    this.touched.set(new Set(chosen.map(({ line }) => line.key)));
    afterNextRender(
      () => this.host.nativeElement.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus(),
      { injector: this.injector },
    );
    return null;
  }

  /** Al desmarcarlo, su monto vuelve a ser el saldo completo. */
  private resetAmount(key: string): void {
    this.drafts.update((drafts) => new Map([...drafts].filter(([k]) => k !== key)));
    this.touched.update((touched) => new Set([...touched].filter((k) => k !== key)));
  }

  private format(amount: number): string {
    return formatNumber(amount, this.locale, '1.2-2');
  }

  private async run(action: () => Promise<void>, failure: string): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await action();
    } catch (err) {
      this.error.set(rejection(err) ?? failure);
    } finally {
      this.busy.set(false);
    }
  }
}
