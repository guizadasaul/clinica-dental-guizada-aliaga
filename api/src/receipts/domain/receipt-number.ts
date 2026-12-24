/** El mayor que se puede elegir: con seis cifras, el número siempre mide igual. */
export const MAX_RECEIPT_NUMBER = 999_999;

/** 1234 → "REC-001234". El mismo formato de next_receipt_number() en la base. */
export function receiptNumberLabel(value: number): string {
  return `REC-${String(value).padStart(6, '0')}`;
}
