export interface CreateQuoteRequest {
  notes?: string;
}

export interface AddQuoteItemRequest {
  treatmentId: string;
  toothNumbers?: number[];
  customPrice?: number;
  quantity?: number;
}

/** Lo que se cobra de un tratamiento: el saldo completo o una parte. */
export interface ChargeLineRequest {
  /** Clave de la línea del presupuesto. */
  key: string;
  amount: number;
}

export interface AddPaymentRequest {
  /** CLI-261: los tratamientos que se pagan y cuánto de cada uno. */
  lines: ChargeLineRequest[];
  /** A mano solo efectivo: el QR BANECO se registra al verificarlo contra el banco (CLI-159). */
  paymentMethod?: 'cash';
  notes?: string;
}
