import type { PendingXrayRequest } from '../domain/pending-xray-requests';
import type { Xray } from '../domain/Xray';

/** Una radiografía con los enlaces temporales para verla. */
export interface XrayView extends Xray {
  fileUrl: string;
  /** null si es un PDF o si el navegador no pudo generar la miniatura. */
  thumbnailUrl: string | null;
}

export interface PatientXrays {
  /** false si el almacenamiento no está configurado: el panel no la ofrece. */
  enabled: boolean;
  xrays: XrayView[];
  requests: PendingXrayRequest[];
  /** Cuándo dejan de servir los enlaces; null si no hay ninguno. */
  urlsExpireAt: Date | null;
}

/**
 * Qué radiografías hay y cuáles se pidieron, sin ningún enlace: para quien
 * solo necesita saber cuántas son y de cuándo (el asistente del doctor).
 */
export interface PatientXrayInventory {
  enabled: boolean;
  xrays: Xray[];
  requests: PendingXrayRequest[];
}

/** A dónde sube el navegador cada archivo elegido. */
export interface XrayUploadTicket {
  id: string;
  uploadUrl: string;
  thumbnailUploadUrl: string | null;
}
