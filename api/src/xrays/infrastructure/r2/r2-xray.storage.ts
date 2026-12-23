import { Injectable } from '@nestjs/common';
import { AwsClient } from 'aws4fetch';
import type { StoredObject, XrayStorage } from '../../domain/XrayStorage.js';
import { SIGNATURE_BYTES } from '../../domain/xray-file.js';

interface R2Connection {
  client: AwsClient;
  bucketUrl: string;
}

/** "bytes 0-11/52311" → 52311 */
function totalFromContentRange(header: string | null): number | null {
  const total = Number(header?.split('/')[1]);
  return Number.isInteger(total) ? total : null;
}

/**
 * Cloudflare R2 por su API compatible con S3. Las variables se leen en cada
 * uso, no al arrancar: sin R2_ENDPOINT, R2_XRAYS_BUCKET, R2_ACCESS_KEY_ID y
 * R2_SECRET_ACCESS_KEY las radiografías quedan apagadas y nada más se rompe
 * (igual que en CI y en los e2e).
 */
@Injectable()
export class R2XrayStorage implements XrayStorage {
  isEnabled(): boolean {
    return this.connection() !== null;
  }

  /**
   * El tipo va firmado: subir otra cosa con esa URL da 403. `ngsw-bypass`
   * saca la subida del service worker de la app instalada, que no informa el
   * avance; va firmado porque R2 valida todos los parámetros de la URL.
   */
  signUpload(
    key: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    return this.signUrl(`${key}?ngsw-bypass=true`, expiresInSeconds, {
      method: 'PUT',
      headers: { 'Content-Type': contentType },
    });
  }

  signDownload(key: string, expiresInSeconds: number): Promise<string> {
    return this.signUrl(key, expiresInSeconds, { method: 'GET' });
  }

  /** Un solo pedido: los primeros bytes, y el tamaño total en Content-Range. */
  async inspect(key: string): Promise<StoredObject | null> {
    const response = await this.request(key, {
      method: 'GET',
      headers: { Range: `bytes=0-${SIGNATURE_BYTES - 1}` },
    });
    if (response.status === 404) {
      return null;
    }
    // 416: el objeto existe pero está vacío, no hay ningún byte para leer.
    if (response.status === 416) {
      return { sizeBytes: 0, head: new Uint8Array() };
    }
    if (!response.ok) {
      throw new Error(`R2 respondió ${response.status} al leer un archivo`);
    }
    const head = new Uint8Array(await response.arrayBuffer());
    return {
      sizeBytes:
        totalFromContentRange(response.headers.get('Content-Range')) ??
        head.length,
      head: head.slice(0, SIGNATURE_BYTES),
    };
  }

  /** Borrar una clave que no existe no es un error (R2 responde 204 igual). */
  async delete(key: string): Promise<void> {
    const response = await this.request(key, { method: 'DELETE' });
    if (!response.ok && response.status !== 404) {
      throw new Error(`R2 respondió ${response.status} al borrar un archivo`);
    }
  }

  private async signUrl(
    keyAndQuery: string,
    expiresInSeconds: number,
    init: { method: string; headers?: Record<string, string> },
  ): Promise<string> {
    const { client, bucketUrl } = this.requireConnection();
    const url = new URL(`${bucketUrl}/${keyAndQuery}`);
    url.searchParams.set('X-Amz-Expires', String(expiresInSeconds));
    const signed = await client.sign(url, {
      ...init,
      aws: { signQuery: true, allHeaders: true },
    });
    return signed.url;
  }

  private request(
    key: string,
    init: { method: string; headers?: Record<string, string> },
  ): Promise<Response> {
    const { client, bucketUrl } = this.requireConnection();
    return client.fetch(`${bucketUrl}/${key}`, init);
  }

  private requireConnection(): R2Connection {
    const connection = this.connection();
    if (!connection) {
      throw new Error('Faltan las variables de R2 para las radiografías');
    }
    return connection;
  }

  private connection(): R2Connection | null {
    const endpoint = process.env['R2_ENDPOINT']?.trim();
    const bucket = process.env['R2_XRAYS_BUCKET']?.trim();
    const accessKeyId = process.env['R2_ACCESS_KEY_ID']?.trim();
    const secretAccessKey = process.env['R2_SECRET_ACCESS_KEY']?.trim();
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
      return null;
    }
    // El panel de Cloudflare muestra el endpoint con el bucket al final
    // (https://<cuenta>.r2.cloudflarestorage.com/<bucket>): sirve igual.
    if (!URL.canParse(endpoint)) {
      return null;
    }
    return {
      client: new AwsClient({
        accessKeyId,
        secretAccessKey,
        service: 's3',
        region: 'auto',
        retries: 2,
      }),
      bucketUrl: `${new URL(endpoint).origin}/${bucket}`,
    };
  }
}
