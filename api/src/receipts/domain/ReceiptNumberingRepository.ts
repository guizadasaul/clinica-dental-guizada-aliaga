export interface LastReceipt {
  /** "REC-001234". */
  number: string;
  issuedAt: Date;
}

/** La numeración de la clínica: una sola, para los pagos de cualquier doctor. */
export interface ReceiptNumbering {
  /** El que va a llevar el próximo pago. */
  nextNumber: number;
  /** El último que se dio; null si todavía no hay pagos. */
  last: LastReceipt | null;
}

export interface IReceiptNumberingRepository {
  get(): Promise<ReceiptNumbering>;
  /** @throws ReceiptNumberTakenError si ya hay un recibo con ese número. */
  setNext(nextNumber: number): Promise<void>;
  /** El primer número sin usar, desde ese inclusive. */
  firstFreeFrom(value: number): Promise<number>;
}

export const ReceiptNumberingRepository = Symbol('ReceiptNumberingRepository');
