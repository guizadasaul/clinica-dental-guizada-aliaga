// Espejo de api/src/xrays/domain/xray-file.ts — cambiar los dos juntos.
import type { XrayContentType } from '../models/xray.model';

const CONTENT_TYPES: readonly string[] = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

/** Para el selector de archivos. En el iPhone, pedir JPEG convierte las fotos HEIC. */
export const XRAY_ACCEPT = CONTENT_TYPES.join(',');

const MB = 1024 * 1024;
export const MAX_XRAY_MB = 25;
/** Tope de archivos por pedido a la API. */
export const MAX_FILES_PER_REQUEST = 20;

export function isXrayContentType(type: string): type is XrayContentType {
  return CONTENT_TYPES.includes(type);
}

/** Por qué no se puede subir ese archivo, o null si se puede. */
export function xrayFileProblem(file: File): string | null {
  if (!isXrayContentType(file.type)) {
    return 'No se puede subir este tipo de archivo. Usa JPG, PNG, WebP o PDF.';
  }
  if (file.size === 0) {
    return 'El archivo está vacío.';
  }
  if (file.size > MAX_XRAY_MB * MB) {
    return `Pesa ${Math.ceil(file.size / MB)} MB; el máximo es ${MAX_XRAY_MB} MB.`;
  }
  return null;
}
