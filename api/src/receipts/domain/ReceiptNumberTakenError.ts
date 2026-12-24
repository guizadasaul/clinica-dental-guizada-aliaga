/** Ya hay un recibo con ese número: dos recibos nunca llevan el mismo. */
export class ReceiptNumberTakenError extends Error {
  constructor() {
    super('receipt number taken');
    this.name = 'ReceiptNumberTakenError';
  }
}
