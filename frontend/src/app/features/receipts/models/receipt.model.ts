/** Un tratamiento que cubrió el pago, con el nombre que tenía al cobrarse. */
export interface ReceiptLine {
  treatmentName: string;
  toothNumbers: number[];
  amount: number;
  /** El saldo de este tratamiento después del pago; null si no se sabe. */
  pendingAfter: number | null;
}

/** La copia fija del recibo de un pago: no cambia aunque después cambien los datos. */
export interface Receipt {
  paymentId: string;
  /** "REC-001234". */
  number: string;
  issuedAt: string;
  patientId: string;
  patientName: string;
  /** "CI 1234567-LP"; null si la ficha no tenía documento. */
  patientDocument: string | null;
  amount: number;
  paymentMethod: string | null;
  notes: string | null;
  /** Suman exactamente `amount`. */
  lines: ReceiptLine[];
  /** El saldo total después del pago; null en los pagos anteriores a los recibos. */
  balanceAfter: number | null;
  /** Quién cobró en efectivo; null en los QR y en los pagos anteriores. */
  collectedByName: string | null;
}

export interface ReceiptList {
  items: Receipt[];
  /** Cuántos hay con ese filtro, en todas las páginas. */
  total: number;
  /** Cuánto suman, en todas las páginas. */
  totalAmount: number;
  page: number;
  pageSize: number;
}
