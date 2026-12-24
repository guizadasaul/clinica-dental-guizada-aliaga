/** Minúsculas y sin tildes: "perez" encuentra "Pérez". */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Las palabras buscadas, ya normalizadas; [] si no se buscó nada. */
export function searchWords(search: string | undefined): string[] {
  return normalizeForSearch(search ?? '')
    .split(/\s+/)
    .filter(Boolean);
}
