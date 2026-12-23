export interface ReceiptFilters {
  /** Nombre del paciente o número de recibo. */
  search?: string;
  /** Días de calendario en la clínica (YYYY-MM-DD), los dos incluidos. */
  from?: string;
  to?: string;
  page?: number;
}
