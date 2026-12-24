/** Lo más que admite un precio base: protege de un cero de más al escribir. */
export const MAX_BASE_PRICE = 999_999.99;

/** Un tratamiento del catálogo como lo ve el administrador al poner precios. */
export interface TreatmentPrice {
  id: string;
  name: string;
  categoryCode: string;
  categoryName: string;
  currency: string;
  basePrice: number;
  /** La consulta que se cobra por QR al reservar en la web. */
  isWebConsultation: boolean;
}

export interface TreatmentPriceChange {
  treatmentId: string;
  basePrice: number;
}

/** Uno de los tratamientos no existe o ya no está activo: no se guarda ninguno. */
export class TreatmentNotInCatalogError extends Error {}
