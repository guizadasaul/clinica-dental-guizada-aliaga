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
