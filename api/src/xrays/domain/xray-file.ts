/** Lo que se acepta como radiografía. Espejo del CHECK de `xray_documents`. */
export const XRAY_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export type XrayContentType = (typeof XRAY_CONTENT_TYPES)[number];

export const MAX_XRAY_BYTES = 25 * 1024 * 1024;
/** La miniatura la genera el navegador (JPEG de 480 px): pesa unos 30 KB. */
export const MAX_THUMBNAIL_BYTES = 1024 * 1024;
export const THUMBNAIL_CONTENT_TYPE: XrayContentType = 'image/jpeg';
/** Con estos bytes del inicio alcanza para reconocer cualquiera de los tipos. */
export const SIGNATURE_BYTES = 12;

export type XrayVariant = 'original' | 'thumbnail';

/**
 * Clave del objeto en R2. Solo lleva ids: el nombre del archivo puede traer
 * el del paciente. Se deriva siempre de acá, nunca se guarda.
 */
export function xrayObjectKey(
  patientId: string,
  xrayId: string,
  variant: XrayVariant,
): string {
  return `patients/${patientId}/xrays/${xrayId}/${variant}`;
}

function startsWith(bytes: Uint8Array, signature: number[], at = 0): boolean {
  return signature.every((byte, i) => bytes[at + i] === byte);
}

/** El tipo real según los primeros bytes, o null si no es uno de los admitidos. */
export function detectContentType(bytes: Uint8Array): XrayContentType | null {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return 'image/jpeg';
  }
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'image/png';
  }
  // RIFF....WEBP
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'image/webp';
  }
  // %PDF-
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return 'application/pdf';
  }
  return null;
}
