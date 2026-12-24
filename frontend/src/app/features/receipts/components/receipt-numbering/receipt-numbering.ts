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
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import type { ReceiptNumbering } from '../../models/receipt-numbering.model';
import { ReceiptNumberingService } from '../../services/receipt-numbering.service';
import { receiptDateTime } from '../../utils/receipt-layout';
import { MAX_RECEIPT_NUMBER, parseReceiptNumber, receiptNumberLabel } from '../../utils/receipt-number';

const SAVE_FAILED = 'No pudimos guardar el número. Lo que escribiste sigue aquí; inténtalo de nuevo.';

/**
 * «Recibos» del administrador: desde qué número siguen, para continuar la
 * numeración de los de papel. Vale para el próximo pago de cualquier doctor;
 * los recibos ya emitidos no cambian.
 */
@Component({
  selector: 'app-receipt-numbering',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PageHeaderComponent],
  templateUrl: './receipt-numbering.html',
  styleUrl: './receipt-numbering.scss',
})
export class ReceiptNumberingComponent implements OnInit {
  private readonly service = inject(ReceiptNumberingService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly numbering = signal<ReceiptNumbering | null>(null);
  protected readonly loadFailed = signal(false);
  protected readonly editing = signal(false);
  protected readonly saving = signal(false);
  protected readonly saved = signal(false);
  protected readonly draft = signal('');
  protected readonly error = signal<string | null>(null);

  protected readonly dateTime = receiptDateTime;

  protected readonly nextLabel = computed(() => {
    const current = this.numbering();
    return current ? receiptNumberLabel(current.nextNumber) : '';
  });

  private readonly draftNumber = computed(() => parseReceiptNumber(this.draft()));

  /** Cómo va a salir en el papel, mientras se escribe. */
  protected readonly preview = computed(() => {
    const value = this.draftNumber();
    return value && value <= MAX_RECEIPT_NUMBER ? receiptNumberLabel(value) : null;
  });

  /** Elegir uno menor se puede (el papel iba más atrás), pero conviene saberlo. */
  protected readonly goesBack = computed(() => {
    const value = this.draftNumber();
    const last = parseReceiptNumber(this.numbering()?.last?.number ?? '');
    return value !== null && last !== null && value < last;
  });

  ngOnInit(): void {
    void this.load();
  }

  protected async load(): Promise<void> {
    this.loadFailed.set(false);
    try {
      this.numbering.set(await firstValueFrom(this.service.get()));
    } catch {
      this.loadFailed.set(true);
    }
  }

  protected edit(): void {
    this.draft.set(String(this.numbering()?.nextNumber ?? ''));
    this.error.set(null);
    this.saved.set(false);
    this.editing.set(true);
    this.focus<HTMLInputElement>('#next-receipt', (input) => input.select());
  }

  protected cancel(): void {
    this.close();
  }

  protected write(value: string): void {
    this.draft.set(value);
    this.error.set(null);
  }

  protected async save(): Promise<void> {
    if (this.saving()) {
      return;
    }
    const value = this.draftNumber();
    if (!value || value > MAX_RECEIPT_NUMBER) {
      this.fail(`Escribe un número entre 1 y ${MAX_RECEIPT_NUMBER}.`);
      return;
    }
    if (value === this.numbering()?.nextNumber) {
      this.close();
      return;
    }
    this.saving.set(true);
    try {
      this.numbering.set(await firstValueFrom(this.service.setNext(value)));
      this.saved.set(true);
      this.close();
    } catch (err) {
      const taken = err instanceof HttpErrorResponse && err.status === 409;
      this.fail(taken ? (err.error as { message: string }).message : SAVE_FAILED);
    } finally {
      this.saving.set(false);
    }
  }

  private fail(message: string): void {
    this.error.set(message);
    this.focus('#next-receipt');
  }

  private close(): void {
    this.editing.set(false);
    this.focus('[data-action="edit"]');
  }

  private focus<T extends HTMLElement>(selector: string, then?: (element: T) => void): void {
    afterNextRender(
      () => {
        const element = this.host.nativeElement.querySelector<T>(selector);
        element?.focus();
        if (element) {
          then?.(element);
        }
      },
      { injector: this.injector },
    );
  }
}
