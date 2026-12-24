import type { TreatmentCurrency } from './treatment.model';

/** Lo más que admite un precio base (el mismo tope que valida la API). */
export const MAX_BASE_PRICE = 999_999.99;

/** Un tratamiento del catálogo como lo ve el administrador al poner precios. */
export interface TreatmentPrice {
  id: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  currency: TreatmentCurrency;
  basePrice: number;
  /** La consulta que se cobra por QR al reservar en la web. */
  isWebConsultation: boolean;
}

export interface TreatmentPriceChange {
  treatmentId: string;
  basePrice: number;
}
