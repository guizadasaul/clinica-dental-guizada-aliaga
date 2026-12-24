/** Iniciales para un avatar, sin contar el "Dr." o "Dra." del nombre público: "Dra. Ana Pérez" → "AP". */
export function initialsOf(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/^(Dr|Dra)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word.charAt(0).toUpperCase())
    .join('');
}
