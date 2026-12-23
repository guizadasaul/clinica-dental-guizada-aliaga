import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { Router, type Params } from '@angular/router';
import { catchError, map, of, startWith, switchMap } from 'rxjs';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { PaginationComponent } from '../../../../shared/ui/pagination/pagination';
import { formatBs } from '../../../../shared/utils/money.util';
import { paymentMethodLabel } from '../../../quotes/utils/quote-lines';
import type { ReceiptList } from '../../models/receipt.model';
import { ReceiptsService } from '../../services/receipts.service';
import { receiptDateTime } from '../../utils/receipt-layout';
import { ReceiptDialogComponent } from '../receipt-dialog/receipt-dialog';

type ListState = { status: 'loading' | 'error' } | { status: 'ready'; list: ReceiptList };

const SEARCH_DEBOUNCE_MS = 250;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string | undefined): string {
  return value && DATE_REGEX.test(value) ? value : '';
}

/**
 * El respaldo de recibos: cada pago con el suyo, para encontrar uno sin saber
 * de qué paciente era y volver a imprimirlo. Los filtros, la página y el
 * recibo abierto van en la URL (?q=, ?desde=, ?hasta=, ?pagina=, ?recibo=):
 * Atrás cierra el recibo y recargar no pierde la búsqueda.
 */
@Component({
  selector: 'app-receipts-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent, PaginationComponent, ReceiptDialogComponent],
  templateUrl: './receipts-page.html',
  styleUrl: './receipts-page.scss',
})
export class ReceiptsPageComponent {
  private readonly receiptsService = inject(ReceiptsService);
  private readonly router = inject(Router);

  readonly q = input<string | undefined>(undefined);
  readonly desde = input<string | undefined>(undefined);
  readonly hasta = input<string | undefined>(undefined);
  readonly pagina = input<string | undefined>(undefined);
  readonly recibo = input<string | undefined>(undefined);

  /** Lo escrito. La URL va sin espacios de sobra: eso no debe borrarlos del campo mientras se escribe. */
  protected readonly search = linkedSignal<string, string>({
    source: () => this.q() ?? '',
    computation: (fromUrl, previous) =>
      previous?.value.trim() === fromUrl ? previous.value : fromUrl,
  });
  protected readonly from = computed(() => validDate(this.desde()));
  protected readonly to = computed(() => validDate(this.hasta()));
  protected readonly page = computed(() => Math.max(1, Math.trunc(Number(this.pagina())) || 1));
  protected readonly filtered = computed(() => Boolean(this.q() || this.from() || this.to()));

  /** Se incrementa para volver a pedir la lista tras un error. */
  private readonly attempt = signal(0);
  private readonly request = computed(() => ({
    attempt: this.attempt(),
    filters: { search: this.q(), from: this.from(), to: this.to(), page: this.page() },
  }));

  protected readonly state = toSignal(
    toObservable(this.request).pipe(
      switchMap(({ filters }) =>
        this.receiptsService.list(filters).pipe(
          map((list): ListState => ({ status: 'ready', list })),
          catchError(() => of<ListState>({ status: 'error' })),
          startWith<ListState>({ status: 'loading' }),
        ),
      ),
    ),
    { initialValue: { status: 'loading' } as ListState },
  );

  protected readonly list = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.list : null;
  });

  private searchTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.searchTimer));
  }

  protected readonly bs = formatBs;
  protected readonly dateTime = receiptDateTime;
  protected readonly methodLabel = paymentMethodLabel;

  protected onSearch(value: string): void {
    this.search.set(value);
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(
      () => this.filter({ q: this.search().trim() || null }),
      SEARCH_DEBOUNCE_MS,
    );
  }

  protected onDate(key: 'desde' | 'hasta', value: string): void {
    this.filter({ [key]: value || null });
  }

  protected clearFilters(): void {
    clearTimeout(this.searchTimer);
    this.search.set('');
    this.filter({ q: null, desde: null, hasta: null });
  }

  protected goToPage(page: number): void {
    this.navigate({ pagina: page === 1 ? null : page });
  }

  protected retry(): void {
    this.attempt.update((n) => n + 1);
  }

  protected open(paymentId: string): void {
    this.navigate({ recibo: paymentId });
  }

  protected closeReceipt(): void {
    this.navigate({ recibo: null }, true);
  }

  /** Cambiar un filtro vuelve a la primera página y no llena el historial de entradas. */
  private filter(params: Params): void {
    this.navigate({ ...params, pagina: null }, true);
  }

  private navigate(queryParams: Params, replaceUrl = false): void {
    void this.router.navigate([], { queryParams, queryParamsHandling: 'merge', replaceUrl });
  }

  protected backToFinances(): void {
    void this.router.navigate(['/dashboard/finanzas']);
  }
}
