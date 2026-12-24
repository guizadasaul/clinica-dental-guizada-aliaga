/** La numeración de la clínica: una sola, para los pagos de cualquier doctor. */
export interface ReceiptNumbering {
  /** El que va a llevar el próximo pago. */
  readonly nextNumber: number;
  /** El último que se dio; null si todavía no hay pagos. */
  readonly last: { readonly number: string; readonly issuedAt: string } | null;
}
