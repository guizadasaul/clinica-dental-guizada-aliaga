import type { XrayContentType } from './xray-file';

/** Una radiografía del paciente. El archivo vive en R2; acá, sus datos. */
export interface Xray {
  id: string;
  patientId: string;
  fileName: string;
  contentType: XrayContentType;
  sizeBytes: number;
  hasThumbnail: boolean;
  /** Fecha en que se tomó (sin hora). */
  takenDate: Date;
  /** Piezas FDI que se ven, de menor a mayor. Vacío = toda la boca. */
  toothNumbers: number[];
  notes: string | null;
  createdAt: Date;
  /** null mientras el navegador no terminó de subirla. */
  uploadedAt: Date | null;
}
