import { TestBed } from '@angular/core/testing';
import { of, throwError, type Observable } from 'rxjs';
import type { Receipt } from '../../models/receipt.model';
import { ReceiptPdfService } from '../../services/receipt-pdf.service';
import { ReceiptPrintService } from '../../services/receipt-print.service';
import { ReceiptsService } from '../../services/receipts.service';
import { fakeReceipt } from '../../testing/receipt.fixture';
import { ReceiptDialogComponent } from './receipt-dialog';

const FILE = new File(['%PDF'], 'recibo-REC-001234.pdf', { type: 'application/pdf' });

interface Options {
  receipt?: Observable<Receipt>;
  pdf?: () => Promise<File>;
  inputs?: Record<string, unknown>;
}

async function setup({ receipt = of(fakeReceipt()), pdf = () => Promise.resolve(FILE), inputs = {} }: Options = {}) {
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.dispatchEvent(new Event('close'));
  });
  const receipts = { getOne: vi.fn(() => receipt), getMine: vi.fn(() => receipt) };
  const printer = { prepare: vi.fn(() => Promise.resolve(true)), print: vi.fn(), clear: vi.fn() };
  const pdfService = { create: vi.fn(pdf) };
  TestBed.configureTestingModule({
    imports: [ReceiptDialogComponent],
    providers: [
      { provide: ReceiptsService, useValue: receipts },
      { provide: ReceiptPrintService, useValue: printer },
      { provide: ReceiptPdfService, useValue: pdfService },
    ],
  });
  const fixture = TestBed.createComponent(ReceiptDialogComponent);
  fixture.componentRef.setInput('paymentId', 'pay-1');
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };
  await settle();
  const button = (label: string) =>
    [...root.querySelectorAll('button')].find((b) => b.textContent!.includes(label));
  return { fixture, root, receipts, printer, pdfService, closed, settle, button };
}

/** Un celular que acepta (o no) compartir archivos. */
function phone(share: () => Promise<void>) {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  const spy = vi.fn(share);
  Object.assign(navigator, { canShare: () => true, share: spy });
  return spy;
}

describe('ReceiptDialogComponent', () => {
  let clicked: HTMLAnchorElement[];

  beforeEach(() => {
    clicked = [];
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    URL.createObjectURL = vi.fn(() => 'blob:recibo');
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push(this);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (navigator as { canShare?: unknown }).canShare;
    delete (navigator as { share?: unknown }).share;
  });

  it('muestra el recibo guardado y lo imprime cuando se lo piden, no antes', async () => {
    const { root, receipts, printer, button } = await setup();

    expect(receipts.getOne).toHaveBeenCalledWith('pay-1');
    const paper = root.querySelector('app-receipt-paper')!;
    expect(paper.textContent).toContain('Recibo REC-001234');
    expect(paper.textContent).toContain('Piezas 14, 15');
    expect(printer.prepare).toHaveBeenCalledWith(paper);
    expect(printer.print).not.toHaveBeenCalled();

    button('Imprimir')!.click();
    expect(printer.print).toHaveBeenCalledOnce();
  });

  it('"Imprimir recibo" al cobrar abre la impresión sola, una vez', async () => {
    const { printer } = await setup({ inputs: { printOnOpen: true } });

    expect(printer.print).toHaveBeenCalledOnce();
  });

  it('el paciente ve el suyo y solo lo guarda', async () => {
    const { receipts, printer, button } = await setup({ inputs: { mine: true } });

    expect(receipts.getMine).toHaveBeenCalledWith('pay-1');
    expect(receipts.getOne).not.toHaveBeenCalled();
    expect(button('Imprimir')).toBeUndefined();
    expect(printer.prepare).not.toHaveBeenCalled();
    expect(button('Descargar PDF')).toBeDefined();
  });

  it('en la computadora descarga el PDF', async () => {
    const { button } = await setup();

    button('Descargar PDF')!.click();

    expect(clicked.map((a) => a.download)).toEqual(['recibo-REC-001234.pdf']);
  });

  it('en el celular lo comparte; cerrar ese menú no es un error', async () => {
    const share = phone(() => Promise.reject(new DOMException('cancelado', 'AbortError')));
    const { button, settle } = await setup();

    button('Compartir PDF')!.click();
    await settle();

    expect(share).toHaveBeenCalledWith({ files: [FILE] });
    expect(clicked).toEqual([]);
  });

  it('si el celular se niega a compartirlo, lo descarga', async () => {
    phone(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    const { button, settle } = await setup();

    button('Compartir PDF')!.click();
    await settle();

    expect(clicked).toHaveLength(1);
  });

  it('si el PDF falla, se puede volver a preparar y mientras tanto imprimir', async () => {
    const pdf = vi.fn().mockRejectedValueOnce(new Error('sin conexión')).mockResolvedValue(FILE);
    const { button, settle } = await setup({ pdf });

    expect(button('Imprimir')!.disabled).toBe(false);
    button('Volver a preparar el PDF')!.click();
    await settle();

    expect(pdf).toHaveBeenCalledTimes(2);
    expect(button('Descargar PDF')).toBeDefined();
  });

  it('si no carga, lo dice y deja reintentar', async () => {
    const { root, receipts, settle, button } = await setup({
      receipt: throwError(() => new Error('500')),
    });

    expect(root.querySelector('[role="alert"]')?.textContent).toContain('No se pudo abrir el recibo');
    expect(button('Imprimir')).toBeUndefined();
    receipts.getOne.mockReturnValue(of(fakeReceipt()));
    button('Reintentar')!.click();
    await settle();

    expect(root.textContent).toContain('REC-001234');
  });

  it('la X lo cierra, y al irse la página vuelve a imprimirse como siempre', async () => {
    const { fixture, root, closed, printer } = await setup();

    root.querySelector<HTMLButtonElement>('[aria-label="Cerrar"]')!.click();
    expect(closed).toHaveBeenCalledOnce();

    fixture.destroy();
    expect(printer.clear).toHaveBeenCalled();
    expect(document.body.style.overflow).toBe('');
  });
});
