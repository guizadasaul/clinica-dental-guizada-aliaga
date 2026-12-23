import type { XrayContentType } from './xray.model';

export interface XrayFileRequest {
  fileName: string;
  contentType: XrayContentType;
  sizeBytes: number;
  hasThumbnail: boolean;
}

/** Los datos de una radiografía, siempre completos: al guardarla y al corregirla. */
export interface XrayDetailsRequest {
  /** YYYY-MM-DD */
  takenDate: string;
  toothNumbers: number[];
  /** Sin valor = sin nota. */
  notes?: string;
}
