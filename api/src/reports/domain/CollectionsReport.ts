/**
 * Cobros en detalle, para el administrador: cuánto entró, por dónde y cuándo.
 * Son totales: ningún pago lleva el nombre del paciente.
 */
export interface CollectionsMethodRow {
  /** payments.payment_method tal como se guardó; null si el pago no lo tiene. */
  method: string | null;
  payments: number;
  amount: number;
}

/** Un día con pagos, en el huso horario de la clínica. */
export interface CollectionsDayRow {
  /** YYYY-MM-DD. */
  date: string;
  payments: number;
  amount: number;
}

export interface CollectionsReport {
  /** YYYY-MM-DD, tal como vino en el query. */
  from: string;
  to: string;
  /** Pagos registrados en el rango. Cada pago tiene su recibo. */
  payments: number;
  amount: number;
  /** De mayor a menor monto. */
  byMethod: CollectionsMethodRow[];
  /** Solo los días con pagos, del más viejo al más nuevo. */
  byDay: CollectionsDayRow[];
  /** Número del primer y del último recibo del rango; null si no hubo pagos. */
  firstReceipt: string | null;
  lastReceipt: string | null;
  /** QR de presupuestos generados que todavía se pueden pagar. No depende del rango. */
  pendingQr: { count: number; amount: number };
  /** QR generados en el rango que se anularon o vencieron sin pagarse. */
  unpaidQr: number;
}
