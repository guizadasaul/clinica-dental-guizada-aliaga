export type XrayContentType = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** Una radiografía del paciente, con enlaces temporales a sus archivos en R2. */
export interface Xray {
  id: string;
  fileName: string;
  contentType: XrayContentType;
  sizeBytes: number;
  /** Fecha en que se tomó (ISO, sin hora útil). */
  takenDate: string;
  /** Piezas FDI, de menor a mayor. Vacío = toda la boca. */
  toothNumbers: number[];
  notes: string | null;
  fileUrl: string;
  /** null en un PDF, o si no se pudo generar. */
  thumbnailUrl: string | null;
}

/** Lo pedido en el diagnóstico ("Solicitar Rayos X") que todavía no se subió. */
export interface PendingXrayRequest {
  requestedAt: string;
  /** Vacío = se pidió por un hallazgo sin pieza. */
  toothNumbers: number[];
}

export interface PatientXrays {
  /** false si el almacenamiento no está configurado: la sección no aparece. */
  enabled: boolean;
  /** La más reciente primero. */
  xrays: Xray[];
  requests: PendingXrayRequest[];
  /** Cuándo dejan de servir los enlaces. */
  urlsExpireAt: string | null;
}

/** A dónde sube el navegador un archivo. */
export interface XrayUploadTicket {
  id: string;
  uploadUrl: string;
  thumbnailUploadUrl: string | null;
}
