import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import type { Receipt } from '../../models/receipt.model';
import { RECEIPT_LOGO_URL, receiptRows } from '../../utils/receipt-layout';

/**
 * El recibo como sale en el rollo de 80 mm: 72 mm útiles, negro puro sobre
 * blanco (la impresora térmica no hace grises ni colores).
 */
@Component({
  selector: 'app-receipt-paper',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './receipt-paper.html',
  styleUrl: './receipt-paper.scss',
})
export class ReceiptPaperComponent {
  readonly receipt = input.required<Receipt>();

  protected readonly rows = computed(() => receiptRows(this.receipt()));
  protected readonly logoUrl = RECEIPT_LOGO_URL;
}
