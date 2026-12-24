import type { Xray } from './Xray';
import type { XrayContentType } from './xray-file';
import type { ExamXrayRequests } from './pending-xray-requests';

export interface CreatePendingXrayData {
  fileName: string;
  contentType: XrayContentType;
  sizeBytes: number;
  hasThumbnail: boolean;
}

/** Lo que el doctor puede corregir de una radiografía. */
export interface XrayDetails {
  takenDate: Date;
  toothNumbers: number[];
  notes: string | null;
}

export interface XrayRepository {
  /** false si la ficha no existe o está dada de baja. */
  patientExists(patientId: string): Promise<boolean>;
  /** Las ya subidas y no eliminadas, la tomada más recientemente primero. */
  findByPatient(patientId: string): Promise<Xray[]>;
  /** Subida o a medio subir, pero no eliminada; null si no es de ese paciente. */
  findOne(patientId: string, xrayId: string): Promise<Xray | null>;
  /** Reserva las filas antes de subir los archivos, en el mismo orden. */
  createPending(
    patientId: string,
    uploadedBy: string,
    files: CreatePendingXrayData[],
  ): Promise<Xray[]>;
  /** Marca que el archivo ya está en R2 y guarda sus datos. */
  complete(
    xrayId: string,
    details: XrayDetails,
    hasThumbnail: boolean,
  ): Promise<Xray>;
  updateDetails(xrayId: string, details: XrayDetails): Promise<Xray>;
  /** Baja lógica; false si no existía o ya estaba eliminada. */
  softDelete(
    patientId: string,
    xrayId: string,
    deletedBy: string,
  ): Promise<boolean>;
  /** Deshace la baja; null si no existía o no estaba eliminada. */
  restore(patientId: string, xrayId: string): Promise<Xray | null>;
  /** Borra de verdad una fila que nunca se terminó de subir. */
  deletePending(xrayId: string): Promise<void>;
  /** Subidas sin terminar creadas antes de esa fecha. */
  findAbandoned(createdBefore: Date): Promise<Xray[]>;
  /** Radiografías pedidas en cada versión del examen, la vigente primero. */
  findExamRequests(patientId: string): Promise<ExamXrayRequests[]>;
}

export const XrayRepository = Symbol('XrayRepository');
