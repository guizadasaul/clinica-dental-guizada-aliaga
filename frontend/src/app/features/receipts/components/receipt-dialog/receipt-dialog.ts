import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import type { Receipt } from '../../models/receipt.model';
import { ReceiptPdfService } from '../../services/receipt-pdf.service';
import { ReceiptPrintService } from '../../services/receipt-print.service';
import { ReceiptsService } from '../../services/receipts.service';
import { ReceiptPaperComponent } from '../receipt-paper/receipt-paper';

type ReceiptState = { status: 'loading' | 'error' } | { status: 'ready'; receipt: Receipt };
type PdfState = { status: 'loading' | 'error' } | { status: 'ready'; file: File };

/**
 * El recibo de un pago, tal como sale impreso, para imprimirlo o guardarlo
 * como PDF. Es un <dialog> modal del navegador: el teclado queda adentro,
 * Escape lo cierra y el foco vuelve a donde estaba.
 */
@Component({
  selector: 'app-receipt-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReceiptPaperComponent],
  templateUrl: './receipt-dialog.html',
  styleUrl: './receipt-dialog.scss',
})
export class ReceiptDialogComponent {
  private readonly receiptsService = inject(ReceiptsService);
  private readonly printer = inject(ReceiptPrintService);
  private readonly pdfService = inject(ReceiptPdfService);

  readonly paymentId = input.required<string>();
  /** El paciente viendo el suyo: solo lo guarda, no lo imprime en el consultorio. */
  readonly mine = input(false);
  /** Abre la impresión apenas el recibo está listo ("Imprimir recibo" al cobrar). */
  readonly printOnOpen = input(false);

  readonly closed = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly paper = viewChild(ReceiptPaperComponent, { read: ElementRef });

  protected readonly state = signal<ReceiptState>({ status: 'loading' });
  protected readonly receipt = computed(() => {
    const state = this.state();
    return state.status === 'ready' ? state.receipt : null;
  });
  protected readonly canPrint = signal(false);

  /** Se arma al abrir: iPhone solo deja compartir un archivo que ya está listo al tocar. */
  protected readonly pdf = signal<PdfState>({ status: 'loading' });
  protected readonly sharesFiles = computed(() => {
    const pdf = this.pdf();
    return pdf.status === 'ready' && canShareFromPhone(pdf.file);
  });

  constructor() {
    const scrollLock = inject(ScrollLockService);
    scrollLock.lock();
    inject(DestroyRef).onDestroy(() => {
      scrollLock.unlock();
      this.printer.clear();
    });
    afterNextRender(() => this.dialog().nativeElement.showModal());

    effect(() => {
      this.paymentId();
      untracked(() => void this.load());
    });
    effect(() => {
      const paper = this.paper() as ElementRef<HTMLElement> | undefined;
      const receipt = this.receipt();
      if (paper && receipt) {
        untracked(() => {
          void this.preparePrint(paper.nativeElement);
          void this.preparePdf(receipt);
        });
      }
    });
  }

  protected async load(): Promise<void> {
    const paymentId = this.paymentId();
    this.state.set({ status: 'loading' });
    this.canPrint.set(false);
    try {
      const receipt = await firstValueFrom(
        this.mine() ? this.receiptsService.getMine(paymentId) : this.receiptsService.getOne(paymentId),
      );
      this.state.set({ status: 'ready', receipt });
    } catch {
      this.state.set({ status: 'error' });
    }
  }

  protected print(): void {
    this.printer.print();
  }

  /** Compartir en el celular, descargar en la computadora; si el PDF falló, lo vuelve a armar. */
  protected async savePdf(): Promise<void> {
    const pdf = this.pdf();
    const receipt = this.receipt();
    if (pdf.status === 'error' && receipt) {
      await this.preparePdf(receipt);
      return;
    }
    if (pdf.status !== 'ready') {
      return;
    }
    if (!this.sharesFiles()) {
      download(pdf.file);
      return;
    }
    try {
      await navigator.share({ files: [pdf.file] });
    } catch (err) {
      // Cerrar el menú de compartir no es un error; que el celular lo rechace, sí.
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        download(pdf.file);
      }
    }
  }

  protected close(): void {
    this.dialog().nativeElement.close();
  }

  private async preparePrint(paper: HTMLElement): Promise<void> {
    if (this.mine() || !(await this.printer.prepare(paper))) {
      return;
    }
    this.canPrint.set(true);
    if (this.printOnOpen()) {
      this.print();
    }
  }

  private async preparePdf(receipt: Receipt): Promise<void> {
    this.pdf.set({ status: 'loading' });
    try {
      const file = await this.pdfService.create(receipt);
      this.pdf.set({ status: 'ready', file });
    } catch {
      this.pdf.set({ status: 'error' });
    }
  }
}

/** Solo en pantallas táctiles: en la computadora es más útil el archivo descargado. */
function canShareFromPhone(file: File): boolean {
  const nav = globalThis.navigator as Navigator | undefined;
  return (
    typeof nav?.canShare === 'function' &&
    globalThis.matchMedia('(pointer: coarse)').matches &&
    nav.canShare({ files: [file] })
  );
}

function download(file: File): void {
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = file.name;
  link.click();
  // Safari empieza la descarga después del clic: revocarla ya la cortaría.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
