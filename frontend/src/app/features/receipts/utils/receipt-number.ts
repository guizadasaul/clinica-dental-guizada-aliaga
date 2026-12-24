/** El mayor que se puede elegir (el mismo tope que valida la API). */
export const MAX_RECEIPT_NUMBER = 999_999;

/** 1234 → "REC-001234", como sale en el recibo. */
export function receiptNumberLabel(value: number): string {
  return `REC-${String(value).padStart(6, '0')}`;
}

/** Lee "12501", "REC-012501", "N° 12.501"…; null si no hay un número. */
export function parseReceiptNumber(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  return digits ? Number(digits) : null;
}
