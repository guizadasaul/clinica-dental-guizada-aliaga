/** Lo que hay realmente guardado en una clave. */
export interface StoredObject {
  sizeBytes: number;
  /** Los primeros bytes del archivo, para reconocer su tipo. */
  head: Uint8Array;
}

/**
 * Dónde viven los archivos (Cloudflare R2). El navegador sube y baja directo
 * con URLs firmadas: por la API nunca pasa el archivo.
 */
export interface XrayStorage {
  /** false si faltan las variables de R2: la función queda apagada. */
  isEnabled(): boolean;
  signUpload(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string>;
  signDownload(key: string, expiresInSeconds: number): Promise<string>;
  /** null si no hay nada en esa clave. */
  inspect(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}

export const XrayStorage = Symbol('XrayStorage');
