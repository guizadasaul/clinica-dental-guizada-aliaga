/** Un tratamiento que cubrió el pago, como se llamaba al cobrarse. */
export interface ReceiptLine {
  treatmentName: string;
  toothNumbers: number[];
  /** Lo que se pagó de este tratamiento. */
  amount: number;
  /**
   * Lo que quedaba debiendo de este tratamiento después del pago; null si no
   * se sabe (pagos anteriores a los recibos, y recibos de antes de este dato).
   */
  pendingAfter: number | null;
}

/**
 * La copia fija del recibo de un pago: lo que decía al cobrarse. Se crea junto
 * con el pago y no se modifica más, aunque después cambien el nombre del
 * paciente, el del tratamiento o el reparto del presupuesto.
 */
export interface Receipt {
  /** Un recibo por pago: se identifica con el id del pago. */
  paymentId: string;
  /** "REC-001234", el mismo de payments.receipt_number. */
  number: string;
  /** Fecha del pago. */
  issuedAt: Date;
  patientId: string;
  patientName: string;
  /** "CI 1234567-LP"; null si la ficha no tenía documento. */
  patientDocument: string | null;
  amount: number;
  /** cash | qr_baneco; los pagos viejos conservan su texto libre. */
  paymentMethod: string | null;
  notes: string | null;
  /** Suman exactamente `amount`. */
  lines: ReceiptLine[];
  /** Lo que quedaba debiendo; null si no se sabe (pagos anteriores a los recibos). */
  balanceAfter: number | null;
  /** Quién cobró en efectivo; null en los QR y en los pagos anteriores. */
  collectedByName: string | null;
}
