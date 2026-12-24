import type { Provider } from '@angular/core';
import { of } from 'rxjs';
import { ReceiptPdfService } from '../services/receipt-pdf.service';
import { ReceiptPrintService } from '../services/receipt-print.service';
import { ReceiptsService } from '../services/receipts.service';
import { fakeReceipt } from './receipt.fixture';

/**
 * Para probar una pantalla que abre el recibo: el diálogo es el de verdad y
 * lo falso son sus servicios. (jsdom tampoco trae los <dialog> modales.)
 */
export function provideReceiptDialogFakes(receipts: object = {}): Provider[] {
  Object.assign(HTMLDialogElement.prototype, {
    showModal: () => {},
    close(this: HTMLDialogElement) {
      this.dispatchEvent(new Event('close'));
    },
  });
  return [
    {
      provide: ReceiptsService,
      useValue: {
        getOne: () => of(fakeReceipt()),
        getMine: () => of(fakeReceipt()),
        ...receipts,
      },
    },
    {
      provide: ReceiptPrintService,
      useValue: { prepare: () => Promise.resolve(true), print: () => {}, clear: () => {} },
    },
    {
      provide: ReceiptPdfService,
      useValue: { create: () => Promise.resolve(new File([], 'recibo.pdf')) },
    },
  ];
}
