/**
 * Los backfills corren en GitHub Actions (workflow DB migrate) y el repo es
 * público: su log lo puede leer cualquiera. Por eso nunca imprimen el nombre,
 * el teléfono ni el correo de un paciente, solo sus iniciales; con la fecha
 * de la cita y el monto alcanza para encontrarlo en el panel.
 */
export function initials(...names: (string | null | undefined)[]): string {
  return names
    .map((name) => name?.trim().charAt(0).toUpperCase() ?? '')
    .filter(Boolean)
    .map((letter) => `${letter}.`)
    .join(' ');
}
