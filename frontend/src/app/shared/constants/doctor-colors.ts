/**
 * Espejo de DOCTOR_COLOR_PALETTE (api/src/shared/doctor-color-palette.ts) —
 * cambiar uno implica revisar el otro. Colores para distinguir de quién es
 * cada turno en la agenda común (CLI-110).
 */
export const DOCTOR_COLOR_PALETTE = [
  '#2563eb',
  '#db2777',
  '#16a34a',
  '#ea580c',
  '#7c3aed',
  '#0891b2',
  '#ca8a04',
  '#dc2626',
] as const;

/** Color de un turno sin doctor con color cargado (no debería pasar, es la red de seguridad). */
export const FALLBACK_DOCTOR_COLOR = '#006879';

type PaletteColor = (typeof DOCTOR_COLOR_PALETTE)[number];

/** Cómo se llama cada color de la paleta, para decirlo en texto junto a la muestra. */
const DOCTOR_COLOR_NAMES: Record<PaletteColor, string> = {
  '#2563eb': 'Azul',
  '#db2777': 'Rosa',
  '#16a34a': 'Verde',
  '#ea580c': 'Naranja',
  '#7c3aed': 'Violeta',
  '#0891b2': 'Turquesa',
  '#ca8a04': 'Mostaza',
  '#dc2626': 'Rojo',
};

/** Un color elegido fuera de la paleta (el selector admite uno libre). */
export const CUSTOM_DOCTOR_COLOR_NAME = 'Color a medida';

/** Nombre del color de un doctor ("#DB2777" → "Rosa"); fuera de la paleta, "Color a medida". */
export function doctorColorName(color: string): string {
  const names: Record<string, string | undefined> = DOCTOR_COLOR_NAMES;
  return names[color.trim().toLowerCase()] ?? CUSTOM_DOCTOR_COLOR_NAME;
}
