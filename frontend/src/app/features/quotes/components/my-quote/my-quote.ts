import {
  Component,
  ChangeDetectionStrategy,
  computed,
  effect,
  inject,
  signal,
  untracked,
  type OnInit,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { catchError, firstValueFrom, map, of, startWith, switchMap } from 'rxjs';
import { QuotesService } from '../../services/quotes.service';
import type { Payment, Quote, QuoteLine } from '../../models/quote.model';
import type { QrCharge } from '../../../finances/models/finance.model';
import { ReceiptDialogComponent } from '../../../receipts/components/receipt-dialog/receipt-dialog';
import { paymentMethodLabel } from '../../utils/quote-lines';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PaginationComponent, PAGE_SIZE } from '../../../../shared/ui/pagination/pagination';
import { clampPage, pageSlice } from '../../../../shared/utils/pagination.util';
import { formatBs } from '../../../../shared/utils/money.util';
import { CLINIC_TIME_ZONE } from '../../../../shared/utils/clinic-date.util';

// Mismo formato corto que Finanzas del doctor (dd/mm/aaaa), en hora de Bolivia.
// CLI-229: la fecha de un tratamiento es de calendario (columna date, medianoche
// UTC): se muestra en UTC para no correrla un día.
const PERFORMED_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'UTC',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const DATE_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

interface QuoteView {
  readonly quote: Quote;
  readonly date: string;
  /** Los pagos del más reciente al más antiguo. */
  readonly payments: Payment[];
}

type LoadState = { status: 'loading' } | { status: 'error' } | { status: 'ready'; views: QuoteView[] };

function byNewest(a: Payment, b: Payment): number {
  return b.paymentDate.localeCompare(a.paymentDate) || b.createdAt.localeCompare(a.createdAt);
}

function toView(quote: Quote): QuoteView {
  const payments = [...quote.payments];
  payments.sort(byNewest);
  return { quote, date: DATE_FORMATTER.format(new Date(quote.createdAt)), payments };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Mi presupuesto" del paciente (CLI-158, rediseñado en CLI-212 y con el
 * estilo de Finanzas del doctor desde CLI-216): lo que debe, lo que pagó con
 * fechas y a qué tratamiento se aplicó cada pago (lo calcula el backend,
 * CLI-218). Desde CLI-219 puede elegir tratamientos con saldo y pagarlos con
 * un QR BANECO; el pago se confirma con "Ya pagué, verificar" (sin polling).
 */
@Component({
  selector: 'app-my-quote',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, PaginationComponent, ReceiptDialogComponent],
  templateUrl: './my-quote.html',
  styleUrl: './my-quote.scss',
})
export class MyQuoteComponent implements OnInit {
  private readonly quotesService = inject(QuotesService);

  /** Se incrementa para volver a pedir los presupuestos (después de un pago). */
  private readonly reload = signal(0);

  protected readonly state = toSignal(
    toObservable(this.reload).pipe(
      switchMap(() =>
        this.quotesService.getMine().pipe(
          map((quotes): LoadState => ({ status: 'ready', views: quotes.map(toView) })),
          catchError(() => of<LoadState>({ status: 'error' })),
          startWith<LoadState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as LoadState },
  );

  protected readonly views = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.views : [];
  });

  /** Totales de todos los presupuestos compartidos. */
  protected readonly totals = computed(() => {
    const quotes = this.views().map((v) => v.quote);
    const total = quotes.reduce((sum, q) => sum + q.totalAmount, 0);
    const paid = quotes.reduce((sum, q) => sum + q.totalPaid, 0);
    const balance = quotes.reduce((sum, q) => sum + q.balance, 0);
    return {
      total,
      paid,
      balance,
      paidPercent: total > 0 ? Math.min(100, Math.round((paid / total) * 100)) : 0,
    };
  });

  // ── Paginación (CLI-216): tratamientos y pagos de cada presupuesto, de a 10 ──
  private readonly pages = signal<Record<string, number>>({});

  private pageOf(key: string, total: number): number {
    return clampPage(this.pages()[key] ?? 1, total, PAGE_SIZE);
  }

  protected linePage(view: QuoteView): number {
    return this.pageOf(`${view.quote.id}:lines`, view.quote.lines.length);
  }

  protected pagedLines(view: QuoteView): QuoteLine[] {
    return pageSlice(view.quote.lines, this.linePage(view), PAGE_SIZE);
  }

  protected paymentPage(view: QuoteView): number {
    return this.pageOf(`${view.quote.id}:payments`, view.payments.length);
  }

  protected pagedPayments(view: QuoteView): Payment[] {
    return pageSlice(view.payments, this.paymentPage(view), PAGE_SIZE);
  }

  protected goToLinePage(view: QuoteView, page: number): void {
    this.pages.update((pages) => ({ ...pages, [`${view.quote.id}:lines`]: page }));
  }

  protected goToPaymentPage(view: QuoteView, page: number): void {
    this.pages.update((pages) => ({ ...pages, [`${view.quote.id}:payments`]: page }));
  }

  /** El pago cuyo recibo está abierto. */
  protected readonly openReceiptId = signal<string | null>(null);

  // ── Selección de tratamientos a pagar (CLI-219) ─────────────────────────
  // Un QR es de un solo presupuesto: elegir en otro reinicia la selección.
  private readonly selection = signal<{ quoteId: string | null; keys: ReadonlySet<string> }>({
    quoteId: null,
    keys: new Set(),
  });
  /** El paciente ya eligió a mano: no se vuelve a marcar nada solo. */
  private selectionTouched = false;

  /** Lo que debe del primer presupuesto con saldo, ya elegido: lo común es pagar el saldo completo. */
  private preselectPending(): void {
    if (this.selectionTouched || this.selection().quoteId !== null) {
      return;
    }
    const view = this.views().find((v) => v.quote.balance > 0);
    if (view) {
      this.selection.set({ quoteId: view.quote.id, keys: new Set(this.pendingLines(view).map((l) => l.key)) });
    }
  }

  protected isSelected(view: QuoteView, line: QuoteLine): boolean {
    const sel = this.selection();
    return sel.quoteId === view.quote.id && sel.keys.has(line.key);
  }

  protected toggleLine(view: QuoteView, line: QuoteLine): void {
    this.selectionTouched = true;
    this.selection.update((sel) => {
      const keys = new Set(sel.quoteId === view.quote.id ? sel.keys : []);
      if (keys.has(line.key)) {
        keys.delete(line.key);
      } else {
        keys.add(line.key);
      }
      return { quoteId: view.quote.id, keys };
    });
  }

  private pendingLines(view: QuoteView): QuoteLine[] {
    return view.quote.lines.filter((l) => l.pending > 0);
  }

  protected pendingCount(view: QuoteView): number {
    return this.pendingLines(view).length;
  }

  protected allSelected(view: QuoteView): boolean {
    const pending = this.pendingLines(view);
    return pending.length > 0 && pending.every((l) => this.isSelected(view, l));
  }

  protected toggleAll(view: QuoteView): void {
    this.selectionTouched = true;
    const keys = this.allSelected(view) ? [] : this.pendingLines(view).map((l) => l.key);
    this.selection.set({ quoteId: view.quote.id, keys: new Set(keys) });
  }

  protected selectedCount(view: QuoteView): number {
    const sel = this.selection();
    return sel.quoteId === view.quote.id ? sel.keys.size : 0;
  }

  protected selectedTotal(view: QuoteView): number {
    return round2(
      view.quote.lines.filter((l) => this.isSelected(view, l)).reduce((sum, l) => sum + l.pending, 0),
    );
  }

  // ── Cobro con QR (CLI-219) ──────────────────────────────────────────────
  /** El QR sin pagar del paciente (generado ahora o antes); null si no tiene. */
  protected readonly charge = signal<QrCharge | null>(null);
  protected readonly qrOpen = signal(false);
  protected readonly busy = signal(false);
  protected readonly qrMessage = signal<string | null>(null);
  protected readonly notice = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  /** Los tratamientos que cubre el QR abierto, con su nombre. */
  protected readonly chargeLines = computed(() => {
    const charge = this.charge();
    if (!charge) {
      return [];
    }
    const lines = this.views().flatMap((v) => v.quote.lines);
    return charge.lines.map((l) => ({
      key: l.lineKey,
      name: lines.find((line) => line.key === l.lineKey)?.treatmentName ?? 'Tratamiento',
      amount: l.amount,
    }));
  });

  constructor() {
    effect(() => {
      if (this.state().status === 'ready') {
        untracked(() => this.preselectPending());
      }
    });
  }

  ngOnInit(): void {
    void this.resumePendingCharge();
  }

  /**
   * CLI-220: un QR que quedó vivo (se cerró la ventana o la pestaña) se
   * verifica solo al entrar: si ya se pagó se confirma; si no, queda el aviso
   * "Tienes un QR sin pagar" para volver a abrirlo.
   */
  private async resumePendingCharge(): Promise<void> {
    let pending: QrCharge | null;
    try {
      pending = await firstValueFrom(this.quotesService.getMyPendingQrCharge());
    } catch {
      return;
    }
    // Si mientras tanto tocó "Pagar" y generó uno, ese es el que vale.
    if (!pending || this.charge()) {
      return;
    }
    this.charge.set(pending);
    await this.verifyQr(undefined, false);
  }

  private async loadPendingCharge(): Promise<void> {
    try {
      this.charge.set(await firstValueFrom(this.quotesService.getMyPendingQrCharge()));
    } catch {
      this.charge.set(null);
    }
  }

  protected async payWithQr(view: QuoteView): Promise<void> {
    const sel = this.selection();
    if (this.busy() || sel.quoteId !== view.quote.id || sel.keys.size === 0) {
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    try {
      const charge = await firstValueFrom(this.quotesService.createMyQrCharge(view.quote.id, [...sel.keys]));
      this.charge.set(charge);
      this.qrMessage.set(null);
      this.qrOpen.set(true);
      this.selection.set({ quoteId: null, keys: new Set() });
      this.selectionTouched = true;
    } catch (err) {
      if (err instanceof HttpErrorResponse && err.status === 409) {
        // Ya tenía uno sin pagar: se lo mostramos para que lo pague o lo anule.
        await this.loadPendingCharge();
        this.qrMessage.set('Ya tenías un QR sin pagar. Págalo o anúlalo para generar otro.');
        this.qrOpen.set(this.charge() !== null);
      } else {
        this.error.set('No pudimos generar el QR. Intenta de nuevo en un momento.');
      }
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * Cerrar la hoja (X, tocar afuera o Escape) solo la esconde: el QR sigue
   * vigente para pagarlo desde la app del banco, y el aviso de arriba lo
   * vuelve a abrir. Se anula solo con "Anular QR". Antes cerrar lo anulaba y
   * en el celular, al ir a la app del banco, el pago quedaba sin QR.
   */
  protected closeQr(): void {
    if (!this.busy()) {
      this.qrOpen.set(false);
    }
  }

  protected openQr(): void {
    this.qrMessage.set(null);
    this.qrOpen.set(true);
  }

  /** El QR como archivo, para guardarlo o mandarlo a la app del banco. */
  private qrFile(charge: QrCharge): File {
    const bytes = Uint8Array.from(atob(charge.qrImageBase64), (c) => c.codePointAt(0) ?? 0);
    return new File([bytes], 'qr-pago-clinica-guizada-aliaga.png', { type: 'image/png' });
  }

  /** Compartir (Web Share) solo donde el navegador puede mandar una imagen: la mayoría de los celulares. */
  protected readonly canShareQr = computed(() => {
    const charge = this.charge();
    const nav = globalThis.navigator as Navigator | undefined;
    if (!charge || typeof nav?.canShare !== 'function') {
      return false;
    }
    try {
      return nav.canShare({ files: [this.qrFile(charge)] });
    } catch {
      return false;
    }
  });

  protected async shareQr(): Promise<void> {
    const charge = this.charge();
    if (!charge) {
      return;
    }
    try {
      await navigator.share({ files: [this.qrFile(charge)], title: 'QR de pago' });
    } catch {
      // Cancelar el menú de compartir no es un error.
    }
  }

  /** Cierra solo si el clic cae en el fondo oscuro, no dentro del panel. */
  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.closeQr();
    }
  }

  /** Consulta a BANECO una sola vez. Si sigue sin pagar, abre el QR (o no, al entrar a la pantalla). */
  protected async verifyQr(pendingMessage?: string, openIfPending = true): Promise<void> {
    const charge = this.charge();
    if (!charge || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.qrMessage.set(null);
    try {
      const result = await firstValueFrom(this.quotesService.verifyMyQrCharge(charge.chargeId));
      if (result.status === 'paid') {
        this.confirmPaid(charge);
      } else if (result.status === 'cancelled') {
        this.finishCharge('El QR fue anulado en BANECO. Puedes generar uno nuevo.');
      } else {
        this.qrMessage.set(
          pendingMessage ?? 'Todavía no recibimos el pago. Si ya pagaste, espera unos segundos y vuelve a verificar.',
        );
        this.qrOpen.set(openIfPending);
      }
    } catch {
      this.qrMessage.set('No pudimos consultar el pago. Intenta de nuevo en un momento.');
      this.qrOpen.set(openIfPending);
    } finally {
      this.busy.set(false);
    }
  }

  protected async cancelQr(
    notice = 'Anulaste el QR. Puedes generar uno nuevo cuando quieras.',
  ): Promise<void> {
    const charge = this.charge();
    if (!charge || this.busy()) {
      return;
    }
    this.busy.set(true);
    this.qrMessage.set(null);
    try {
      const result = await firstValueFrom(this.quotesService.cancelMyQrCharge(charge.chargeId));
      if (result.status === 'paid') {
        // Ya había pagado: no se anuló, se registró el pago.
        this.confirmPaid(charge);
      } else {
        this.finishCharge(notice);
      }
    } catch {
      // Nunca se da por anulado sin confirmación: el QR sigue abierto.
      this.qrMessage.set('No pudimos anular el QR. Si ya pagaste, presiona "Ya pagué, verificar".');
      this.qrOpen.set(true);
    } finally {
      this.busy.set(false);
    }
  }

  private confirmPaid(charge: QrCharge): void {
    this.finishCharge(`¡Pago confirmado! Registramos ${this.bs(charge.amount)}.`);
    this.selectionTouched = false;
    this.selection.set({ quoteId: null, keys: new Set() });
    this.reload.update((n) => n + 1);
  }

  private finishCharge(notice: string): void {
    this.charge.set(null);
    this.qrOpen.set(false);
    this.notice.set(notice);
  }

  protected readonly bs = formatBs;

  /** CLI-229: si el doctor ya realizó el tratamiento. */
  protected performedLabel(performedAt: string | null): string {
    return performedAt
      ? `Realizado el ${PERFORMED_FORMATTER.format(new Date(performedAt))}`
      : 'Por realizar';
  }
  protected readonly methodLabel = paymentMethodLabel;
  protected readonly paymentDate = (iso: string) => DATE_FORMATTER.format(new Date(iso));
}
