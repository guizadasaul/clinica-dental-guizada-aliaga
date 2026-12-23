import type { DentalExamKind } from '../../patients/domain/DentalExam';
import type { Xray } from './Xray';

/** Radiografías pedidas ("Solicitar Rayos X") en una versión del examen. */
export interface ExamXrayRequests {
  kind: DentalExamKind;
  recordedAt: Date;
  /** Una por hallazgo marcado; null = hallazgo general, sin pieza. */
  toothNumbers: (number | null)[];
}

/** Lo que se pidió un mismo día y todavía no se subió. */
export interface PendingXrayRequest {
  requestedAt: Date;
  /** De menor a mayor. Vacío = se pidió por un hallazgo sin pieza. */
  toothNumbers: number[];
}

/**
 * Desde cuándo está pedida esa pieza. Una corrección copia los hallazgos a
 * una versión nueva: se retrocede mientras la siga pidiendo, sin salir del
 * diagnóstico actual, para no reabrir una radiografía que ya se subió.
 */
function requestedSince(
  exams: ExamXrayRequests[],
  toothNumber: number | null,
): Date {
  let since = exams[0].recordedAt;
  for (const exam of exams) {
    if (!exam.toothNumbers.includes(toothNumber)) {
      break;
    }
    since = exam.recordedAt;
    if (exam.kind === 'diagnosis') {
      break;
    }
  }
  return since;
}

/** Una radiografía sin piezas es de toda la boca: cubre cualquier pedido. */
function covers(xray: Xray, toothNumber: number | null, since: Date): boolean {
  if (xray.uploadedAt === null || xray.uploadedAt < since) {
    return false;
  }
  return (
    toothNumber === null ||
    xray.toothNumbers.length === 0 ||
    xray.toothNumbers.includes(toothNumber)
  );
}

/**
 * Lo que el diagnóstico vigente pidió y todavía no tiene su radiografía,
 * agrupado por fecha de pedido (la más reciente primero). `exams` viene con
 * la versión vigente primero.
 */
export function pendingXrayRequests(
  exams: ExamXrayRequests[],
  xrays: Xray[],
): PendingXrayRequest[] {
  if (exams.length === 0) {
    return [];
  }
  const byDate = new Map<number, number[]>();
  for (const toothNumber of new Set(exams[0].toothNumbers)) {
    const since = requestedSince(exams, toothNumber);
    if (xrays.some((xray) => covers(xray, toothNumber, since))) {
      continue;
    }
    const teeth = byDate.get(since.getTime()) ?? [];
    if (toothNumber !== null) {
      teeth.push(toothNumber);
    }
    byDate.set(since.getTime(), teeth);
  }
  return [...byDate.entries()]
    .sort(([a], [b]) => b - a)
    .map(([time, teeth]) => ({
      requestedAt: new Date(time),
      toothNumbers: teeth.toSorted((a, b) => a - b),
    }));
}
