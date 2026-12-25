import {
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { XrayRepository } from '../domain/XrayRepository';
import type {
  CreatePendingXrayData,
  XrayDetails,
  XrayRepository as IXrayRepository,
} from '../domain/XrayRepository';
import { XrayStorage } from '../domain/XrayStorage';
import type { XrayStorage as IXrayStorage } from '../domain/XrayStorage';
import type { Xray } from '../domain/Xray';
import {
  detectContentType,
  MAX_THUMBNAIL_BYTES,
  THUMBNAIL_CONTENT_TYPE,
  xrayObjectKey,
} from '../domain/xray-file';
import { pendingXrayRequests } from '../domain/pending-xray-requests';
import type {
  PatientXrayInventory,
  PatientXrays,
  XrayUploadTicket,
  XrayView,
} from './xray-view';

/** Alcanza para 25 MB con una conexión lenta de celular. */
export const UPLOAD_URL_TTL_SECONDS = 15 * 60;
export const DOWNLOAD_URL_TTL_SECONDS = 60 * 60;

/**
 * Radiografías de la ficha: solo las ve y las maneja el odontólogo. El
 * archivo va directo del navegador a R2; acá se firman los enlaces y se
 * comprueba lo que llegó.
 */
@Injectable()
export class XraysService {
  constructor(
    @Inject(XrayRepository) private readonly xrayRepo: IXrayRepository,
    @Inject(XrayStorage) private readonly storage: IXrayStorage,
  ) {}

  async findByPatient(
    patientId: string,
    now: Date = new Date(),
  ): Promise<PatientXrays> {
    await this.assertPatient(patientId);
    if (!this.storage.isEnabled()) {
      return { enabled: false, xrays: [], requests: [], urlsExpireAt: null };
    }
    const [xrays, exams] = await Promise.all([
      this.xrayRepo.findByPatient(patientId),
      this.xrayRepo.findExamRequests(patientId),
    ]);
    return {
      enabled: true,
      xrays: await Promise.all(xrays.map((xray) => this.toView(xray))),
      requests: pendingXrayRequests(exams, xrays),
      urlsExpireAt:
        xrays.length > 0
          ? new Date(now.getTime() + DOWNLOAD_URL_TTL_SECONDS * 1000)
          : null,
    };
  }

  /**
   * Las radiografías del paciente sin firmar ningún enlace: nadie que use
   * esto puede abrir un archivo.
   */
  async findInventory(patientId: string): Promise<PatientXrayInventory> {
    await this.assertPatient(patientId);
    if (!this.storage.isEnabled()) {
      return { enabled: false, xrays: [], requests: [] };
    }
    const [xrays, exams] = await Promise.all([
      this.xrayRepo.findByPatient(patientId),
      this.xrayRepo.findExamRequests(patientId),
    ]);
    return {
      enabled: true,
      xrays,
      requests: pendingXrayRequests(exams, xrays),
    };
  }

  /** Reserva las radiografías y dice a dónde subir cada archivo. */
  async startUploads(
    patientId: string,
    doctorId: string,
    files: CreatePendingXrayData[],
  ): Promise<XrayUploadTicket[]> {
    this.assertEnabled();
    await this.assertPatient(patientId);
    const pending = await this.xrayRepo.createPending(
      patientId,
      doctorId,
      files,
    );
    return Promise.all(
      pending.map(async (xray) => ({
        id: xray.id,
        uploadUrl: await this.storage.signUpload(
          xrayObjectKey(patientId, xray.id, 'original'),
          xray.contentType,
          UPLOAD_URL_TTL_SECONDS,
        ),
        thumbnailUploadUrl: xray.hasThumbnail
          ? await this.storage.signUpload(
              xrayObjectKey(patientId, xray.id, 'thumbnail'),
              THUMBNAIL_CONTENT_TYPE,
              UPLOAD_URL_TTL_SECONDS,
            )
          : null,
      })),
    );
  }

  /**
   * El navegador avisa que terminó de subir. Se comprueba en R2 que el
   * archivo esté y sea lo que dijo ser: la firma no limita el tamaño. Si ya
   * estaba completa (dos toques en Guardar), se devuelve tal cual.
   */
  async completeUpload(
    patientId: string,
    xrayId: string,
    details: XrayDetails,
  ): Promise<XrayView> {
    this.assertEnabled();
    await this.assertPatient(patientId);
    const xray = await this.getXray(patientId, xrayId);
    if (xray.uploadedAt !== null) {
      return this.toView(xray);
    }

    const key = xrayObjectKey(patientId, xrayId, 'original');
    const stored = await this.storage.inspect(key);
    if (!stored) {
      throw new UnprocessableEntityException(
        'El archivo no terminó de subir. Vuelve a intentarlo.',
      );
    }
    if (
      stored.sizeBytes !== xray.sizeBytes ||
      detectContentType(stored.head) !== xray.contentType
    ) {
      await this.discard(xray);
      throw new UnprocessableEntityException(
        'El archivo no es una imagen o un PDF válido.',
      );
    }
    const hasThumbnail = await this.checkThumbnail(xray);
    return this.toView(
      await this.xrayRepo.complete(xrayId, details, hasThumbnail),
    );
  }

  async updateDetails(
    patientId: string,
    xrayId: string,
    details: XrayDetails,
  ): Promise<XrayView> {
    this.assertEnabled();
    await this.assertPatient(patientId);
    const xray = await this.getXray(patientId, xrayId);
    if (xray.uploadedAt === null) {
      throw this.notFound();
    }
    return this.toView(await this.xrayRepo.updateDetails(xrayId, details));
  }

  /** Baja lógica: el archivo queda en R2 y se puede deshacer. */
  async delete(
    patientId: string,
    xrayId: string,
    doctorId: string,
  ): Promise<void> {
    await this.assertPatient(patientId);
    if (!(await this.xrayRepo.softDelete(patientId, xrayId, doctorId))) {
      throw this.notFound();
    }
  }

  async restore(patientId: string, xrayId: string): Promise<XrayView> {
    this.assertEnabled();
    await this.assertPatient(patientId);
    const xray = await this.xrayRepo.restore(patientId, xrayId);
    if (!xray) {
      throw this.notFound();
    }
    return this.toView(xray);
  }

  /** Borra las subidas que quedaron a medias; devuelve cuántas. */
  async purgeAbandoned(createdBefore: Date): Promise<number> {
    if (!this.storage.isEnabled()) {
      return 0;
    }
    const abandoned = await this.xrayRepo.findAbandoned(createdBefore);
    for (const xray of abandoned) {
      await this.discard(xray);
    }
    return abandoned.length;
  }

  /**
   * La miniatura es un extra: si no llegó o no es un JPEG chico, se descarta
   * y la radiografía se guarda igual, sin ella.
   */
  private async checkThumbnail(xray: Xray): Promise<boolean> {
    if (!xray.hasThumbnail) {
      return false;
    }
    const key = xrayObjectKey(xray.patientId, xray.id, 'thumbnail');
    const stored = await this.storage.inspect(key);
    if (!stored) {
      return false;
    }
    if (
      stored.sizeBytes <= MAX_THUMBNAIL_BYTES &&
      detectContentType(stored.head) === THUMBNAIL_CONTENT_TYPE
    ) {
      return true;
    }
    await this.storage.delete(key);
    return false;
  }

  /** Primero los archivos: si R2 falla, la fila queda y se reintenta mañana. */
  private async discard(xray: Xray): Promise<void> {
    await this.storage.delete(
      xrayObjectKey(xray.patientId, xray.id, 'original'),
    );
    await this.storage.delete(
      xrayObjectKey(xray.patientId, xray.id, 'thumbnail'),
    );
    await this.xrayRepo.deletePending(xray.id);
  }

  private async toView(xray: Xray): Promise<XrayView> {
    const sign = (variant: 'original' | 'thumbnail') =>
      this.storage.signDownload(
        xrayObjectKey(xray.patientId, xray.id, variant),
        DOWNLOAD_URL_TTL_SECONDS,
      );
    return {
      ...xray,
      fileUrl: await sign('original'),
      thumbnailUrl: xray.hasThumbnail ? await sign('thumbnail') : null,
    };
  }

  private async getXray(patientId: string, xrayId: string): Promise<Xray> {
    const xray = await this.xrayRepo.findOne(patientId, xrayId);
    if (!xray) {
      throw this.notFound();
    }
    return xray;
  }

  private async assertPatient(patientId: string): Promise<void> {
    if (!(await this.xrayRepo.patientExists(patientId))) {
      throw new NotFoundException(`Paciente con id ${patientId} no encontrado`);
    }
  }

  private assertEnabled(): void {
    if (!this.storage.isEnabled()) {
      throw new ServiceUnavailableException(
        'El almacenamiento de radiografías no está configurado',
      );
    }
  }

  private notFound(): NotFoundException {
    return new NotFoundException('Radiografía no encontrada');
  }
}
