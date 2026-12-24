const BS_FORMATTER = new Intl.NumberFormat('es-BO', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** El monto solo, para una columna donde la moneda ya se sabe: "1.250,00". */
export function formatAmount(value: number): string {
  return BS_FORMATTER.format(value);
}

/** Monto en bolivianos tal como lo ve el paciente: "Bs. 1.250,00". */
export function formatBs(value: number): string {
  return `Bs. ${formatAmount(value)}`;
}

/** Miles en grupos de tres, con punto o con coma: "1.250", "12,500". */
const THOUSANDS = /^[1-9]\d{0,2}(?:(?:\.\d{3})+|(?:,\d{3})+)$/;

/**
 * Lee un monto escrito a mano: "250", "250,5", "250.50", "1.250", "1.250,00" o
 * "Bs. 1,250.00". Uno o dos dígitos tras el último signo son centavos; tres,
 * miles. null si no se entiende.
 */
export function parseAmount(text: string): number | null {
  const clean = text.replaceAll(/\s/g, '').replace(/^(?:bs\.?|\$)/i, '');
  const sign = Math.max(clean.lastIndexOf('.'), clean.lastIndexOf(','));
  const tail = clean.slice(sign + 1);
  const hasCents = sign !== -1 && /^\d{0,2}$/.test(tail);
  const whole = hasCents ? clean.slice(0, sign) : clean;
  if (!/^\d+$/.test(whole) && !THOUSANDS.test(whole)) {
    return null;
  }
  return Number(`${whole.replaceAll(/[.,]/g, '')}.${hasCents ? tail : ''}`);
}
