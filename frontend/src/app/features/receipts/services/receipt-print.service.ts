import { DOCUMENT, Injectable, inject } from '@angular/core';

const PAPER_WIDTH_MM = 80;
/** Más alto que ancho siempre: si no, el navegador lo toma como hoja apaisada y lo gira. */
const MIN_HEIGHT_MM = 100;
/** Un redondeo hacia abajo mandaría la última línea a una segunda hoja. */
const SLACK_MM = 2;
const MM_PER_CSS_PX = 25.4 / 96;

const PRINT_CLASS = 'receipt-print';

/**
 * Imprime un recibo solo, sin el resto de la pantalla, en una hoja del alto
 * exacto del recibo: así la impresora corta donde termina. El alto se mide
 * porque CSS no tiene un "80mm por lo que ocupe" (`80mm auto` no es válido).
 *
 * Se prepara al abrir el recibo y no al tocar "Imprimir": Safari exige que la
 * impresión salga en el mismo toque. Mientras está preparado, Ctrl+P también
 * imprime el recibo.
 */
@Injectable({ providedIn: 'root' })
export class ReceiptPrintService {
  private readonly document = inject(DOCUMENT);
  private nodes: Element[] = [];
  private preparation = 0;

  /** `paper` es el recibo ya dibujado en pantalla; false si se cerró antes de terminar. */
  async prepare(paper: HTMLElement): Promise<boolean> {
    this.clear();
    const preparation = this.preparation;
    await this.assetsReady(paper);
    if (preparation !== this.preparation) {
      return false;
    }

    // offsetHeight y no getBoundingClientRect: la animación de entrada del
    // diálogo escala el recibo, y eso no puede achicar la hoja.
    const height = Math.max(
      MIN_HEIGHT_MM,
      Math.ceil(paper.offsetHeight * MM_PER_CSS_PX) + SLACK_MM,
    );
    const style = this.document.createElement('style');
    style.textContent = `
      .${PRINT_CLASS} { display: none; }
      @page { size: ${PAPER_WIDTH_MM}mm ${height}mm; margin: 0; }
      @media print {
        html, body { height: auto !important; overflow: visible !important; background: #fff !important; }
        body > :not(.${PRINT_CLASS}) { display: none !important; }
        .${PRINT_CLASS} { display: block; width: ${PAPER_WIDTH_MM}mm; }
      }`;
    const sheet = this.document.createElement('div');
    sheet.className = PRINT_CLASS;
    sheet.setAttribute('aria-hidden', 'true');
    // La copia conserva los atributos con los que Angular aplica los estilos.
    sheet.append(paper.cloneNode(true));

    this.document.head.append(style);
    this.document.body.append(sheet);
    this.nodes = [style, sheet];
    return true;
  }

  print(): void {
    this.document.defaultView?.print();
  }

  /** Al cerrar el recibo: la página vuelve a imprimirse como siempre. */
  clear(): void {
    this.preparation += 1;
    for (const node of this.nodes) {
      node.remove();
    }
    this.nodes = [];
  }

  /** La letra y el logo cambian el alto: se mide con los dos cargados. */
  private async assetsReady(paper: HTMLElement): Promise<void> {
    const images = [...paper.querySelectorAll('img')].map((image) =>
      // Sin el logo el recibo se imprime igual.
      image.decode().catch(() => undefined),
    );
    await Promise.all([this.document.fonts?.ready, ...images]);
  }
}
