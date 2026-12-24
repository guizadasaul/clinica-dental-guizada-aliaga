import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  Injector,
  OnInit,
  afterNextRender,
  computed,
  inject,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import type { HasUnsavedChanges } from '../../../../core/guards/unsaved-changes.guard';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { formatAmount, parseAmount } from '../../../../shared/utils/money.util';
import { MAX_BASE_PRICE, type TreatmentPrice } from '../../models/treatment-price.model';
import { TreatmentPricesService } from '../../services/treatment-prices.service';

const SAVE_FAILED = 'No pudimos guardar. Lo que escribiste sigue aquí; inténtalo de nuevo.';

/** Lo escrito y todavía sin guardar: id del tratamiento → texto del campo. */
type Drafts = ReadonlyMap<string, string>;

interface PriceRow {
  readonly price: TreatmentPrice;
  readonly symbol: string;
  readonly text: string;
  readonly value: number | null;
  readonly changed: boolean;
  readonly before: string;
  readonly error: string | null;
}

interface PriceGroup {
  readonly code: string;
  readonly name: string;
  readonly rows: PriceRow[];
}

/** Lo último que pasó, a la vista hasta el próximo cambio. */
type Notice =
  | { readonly kind: 'saved'; readonly count: number }
  | { readonly kind: 'discarded'; readonly drafts: Drafts };

/** Minúsculas y sin tildes: "extraccion" encuentra "Extracción". */
function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replaceAll(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .trim();
}

function errorFor(value: number | null): string | null {
  if (value === null || value <= 0) {
    return 'Escribe un precio mayor que 0, como 250,50.';
  }
  return value > MAX_BASE_PRICE ? `El máximo es ${formatAmount(MAX_BASE_PRICE)}.` : null;
}

/**
 * «Precios» del administrador: el precio base de cada tratamiento, igual para
 * todos los doctores. Se escriben los que haga falta y se guardan juntos.
 */
@Component({
  selector: 'app-treatment-prices',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent],
  templateUrl: './treatment-prices.html',
  styleUrl: './treatment-prices.scss',
})
export class TreatmentPricesComponent implements OnInit, HasUnsavedChanges {
  private readonly service = inject(TreatmentPricesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  private readonly prices = signal<TreatmentPrice[] | null>(null);
  private readonly drafts = signal<Drafts>(new Map());
  /** Los campos de los que ya se salió: recién ahí se marca un error. */
  private readonly touched = signal<ReadonlySet<string>>(new Set());

  /** Recién se entró al campo: el toque que lo abrió todavía no terminó. */
  private entering = false;

  protected readonly loadFailed = signal(false);
  protected readonly query = signal('');
  protected readonly saving = signal(false);
  protected readonly saveError = signal<string | null>(null);
  protected readonly notice = signal<Notice | null>(null);

  private readonly rows = computed<PriceRow[] | null>(() => {
    const drafts = this.drafts();
    const touched = this.touched();
    return (
      this.prices()?.map((price) => {
        const before = formatAmount(price.basePrice);
        const text = drafts.get(price.id) ?? before;
        const value = parseAmount(text);
        return {
          price,
          symbol: price.currency === 'USD' ? '$' : 'Bs.',
          text,
          value,
          changed: value !== price.basePrice,
          before,
          error: touched.has(price.id) ? errorFor(value) : null,
        };
      }) ?? null
    );
  });

  protected readonly changes = computed(() => (this.rows() ?? []).filter((row) => row.changed));

  /** Por categoría, en el orden del catálogo. Buscar mira el nombre y la categoría. */
  protected readonly groups = computed<PriceGroup[] | null>(() => {
    const rows = this.rows();
    if (!rows) {
      return null;
    }
    const wanted = normalize(this.query());
    const groups = new Map<string, PriceGroup>();
    for (const row of rows) {
      const { categoryCode, categoryName, name } = row.price;
      if (!normalize(`${name} ${categoryName}`).includes(wanted)) {
        continue;
      }
      const group = groups.get(categoryCode) ?? { code: categoryCode, name: categoryName, rows: [] };
      group.rows.push(row);
      groups.set(categoryCode, group);
    }
    return [...groups.values()];
  });

  /** El renglón de la barra de abajo; null si no hay nada que decir. */
  protected readonly status = computed<string | null>(() => {
    const count = this.changes().length;
    if (count > 0) {
      return count === 1 ? '1 precio cambiado' : `${count} precios cambiados`;
    }
    const notice = this.notice();
    if (notice?.kind === 'saved') {
      return notice.count === 1 ? '1 precio guardado' : `${notice.count} precios guardados`;
    }
    return notice ? 'Cambios descartados' : null;
  });

  ngOnInit(): void {
    void this.load();
  }

  hasUnsavedChanges(): boolean {
    return this.changes().length > 0;
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      this.prices.set(await firstValueFrom(this.service.getAll()));
    } catch {
      this.loadFailed.set(true);
    }
  }

  /** El precio entero queda seleccionado: se escribe el nuevo encima. */
  protected enter(input: HTMLInputElement): void {
    this.entering = true;
    input.select();
    // Después de dibujar: el aviso del campo anterior pudo empujar a este
    // detrás de la barra de guardar (el margen está en `scroll-margin`).
    afterNextRender(() => input.scrollIntoView({ block: 'nearest' }), { injector: this.injector });
  }

  /** Safari quita la selección al soltar el dedo o el mouse: se repone una vez. */
  protected tap(input: HTMLInputElement): void {
    if (this.entering) {
      input.select();
    }
    this.entering = false;
  }

  protected write(id: string, text: string): void {
    this.drafts.update((drafts) => new Map(drafts).set(id, text));
    this.notice.set(null);
    this.saveError.set(null);
  }

  /**
   * Al salir del campo, el precio queda escrito como se entendió: "1250" →
   * "1.250,00". Mira lo último escrito y no lo que pintó la plantilla: al pasar
   * rápido de un campo a otro, el dibujo puede ir un paso atrás.
   */
  protected leave(id: string, input: HTMLInputElement): void {
    const row = this.rows()?.find(({ price }) => price.id === id);
    if (!row || !this.drafts().has(id)) {
      return;
    }
    if (!row.changed) {
      this.restore(id, input);
      return;
    }
    this.touched.update((touched) => new Set(touched).add(id));
    if (row.value !== null) {
      input.value = formatAmount(row.value);
      this.drafts.update((drafts) => new Map(drafts).set(id, input.value));
    }
  }

  /** Escape: ese precio vuelve a como estaba. */
  protected restore(id: string, input: HTMLInputElement): void {
    this.drafts.update((drafts) => new Map([...drafts].filter(([key]) => key !== id)));
    this.touched.update((touched) => new Set([...touched].filter((key) => key !== id)));
    input.value = this.rows()?.find(({ price }) => price.id === id)?.text ?? '';
  }

  protected discard(): void {
    this.notice.set({ kind: 'discarded', drafts: this.drafts() });
    this.clearDrafts();
    this.focus('[data-action="undo"]');
  }

  protected undoDiscard(): void {
    const notice = this.notice();
    if (notice?.kind === 'discarded') {
      this.drafts.set(notice.drafts);
      this.notice.set(null);
      this.focus('[data-action="save"]');
    }
  }

  protected async save(): Promise<void> {
    const changes = this.changes();
    if (this.saving() || changes.length === 0) {
      return;
    }
    const wrong = changes.find((row) => errorFor(row.value));
    if (wrong) {
      this.touched.set(new Set(changes.map((row) => row.price.id)));
      // Puede haber quedado fuera de la búsqueda: se muestra todo para verlo.
      this.query.set('');
      this.focus(`#price-${wrong.price.id}`);
      return;
    }
    this.saving.set(true);
    this.saveError.set(null);
    try {
      const saved = await firstValueFrom(
        this.service.update(changes.map(({ price, value }) => ({ treatmentId: price.id, basePrice: value! }))),
      );
      this.prices.set(saved);
      this.clearDrafts();
      this.notice.set({ kind: 'saved', count: changes.length });
    } catch (err) {
      const gone = err instanceof HttpErrorResponse && err.status === 404;
      this.saveError.set(gone ? (err.error as { message: string }).message : SAVE_FAILED);
    } finally {
      this.saving.set(false);
    }
  }

  private clearDrafts(): void {
    this.drafts.set(new Map());
    this.touched.set(new Set());
    this.saveError.set(null);
  }

  private focus(selector: string): void {
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus(), {
      injector: this.injector,
    });
  }
}
