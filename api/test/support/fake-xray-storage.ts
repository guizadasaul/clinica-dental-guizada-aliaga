import type {
  StoredObject,
  XrayStorage,
} from '../../src/xrays/domain/XrayStorage';

/** R2 en memoria: `put` hace lo que el navegador con la URL firmada. */
export class FakeXrayStorage implements XrayStorage {
  readonly objects = new Map<string, Buffer>();

  isEnabled(): boolean {
    return true;
  }

  signUpload(key: string): Promise<string> {
    return Promise.resolve(`https://r2.test/${key}?op=put`);
  }

  signDownload(key: string): Promise<string> {
    return Promise.resolve(`https://r2.test/${key}?op=get`);
  }

  inspect(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return Promise.resolve(
      object
        ? { sizeBytes: object.length, head: object.subarray(0, 12) }
        : null,
    );
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  put(signedUrl: string, body: Buffer): void {
    this.objects.set(new URL(signedUrl).pathname.slice(1), body);
  }
}
