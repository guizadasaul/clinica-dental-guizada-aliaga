/** Lado mayor de la miniatura: alcanza para la ficha en pantallas de alta densidad. */
const MAX_SIDE = 480;
const QUALITY = 0.8;

/**
 * Miniatura JPEG de una imagen, hecha en el navegador (Safari no sabe
 * codificar WebP). null si no se pudo: la radiografía se sube igual, sin ella.
 */
export async function createThumbnail(file: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // Una foto de celular ocupa unos 50 MB en memoria: se suelta enseguida.
    bitmap.close();
    return await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  } catch {
    return null;
  }
}
