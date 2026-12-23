import type { Receipt } from './Receipt';

export interface ReceiptFilters {
  /** Nombre del paciente o número de recibo, sin distinguir tildes ni mayúsculas. */
  search?: string;
  /** Desde este momento, incluido. */
  from?: Date;
  /** Hasta este momento, sin incluirlo. */
  before?: Date;
}

export interface ReceiptPage {
  items: Receipt[];
  /** Cuántos hay con ese filtro, en todas las páginas. */
  total: number;
  /** Cuánto suman, en todas las páginas. */
  totalAmount: number;
}

export interface IReceiptRepository {
  /** Los más recientes primero. */
  list(
    filters: ReceiptFilters,
    skip: number,
    take: number,
  ): Promise<ReceiptPage>;
  findByPaymentId(paymentId: string): Promise<Receipt | null>;
  /** Solo si el pago es del paciente y de un presupuesto que ya se compartió con él. */
  findSharedWithPatient(
    patientId: string,
    paymentId: string,
  ): Promise<Receipt | null>;
  /** Presupuestos con algún pago que todavía no tiene recibo. */
  findQuotesMissingReceipts(): Promise<string[]>;
  /** Crea los recibos que le falten a ese presupuesto; devuelve cuántos. */
  issueMissing(quoteId: string): Promise<number>;
}

export const ReceiptRepository = Symbol('IReceiptRepository');
