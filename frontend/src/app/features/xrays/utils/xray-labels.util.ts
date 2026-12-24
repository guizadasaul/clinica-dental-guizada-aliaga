import { CLINIC_TIME_ZONE } from '../../../shared/utils/clinic-date.util';
import type { PendingXrayRequest, Xray } from '../models/xray.model';

const LIST = new Intl.ListFormat('es', { type: 'conjunction' });

// La fecha en que se tomó no tiene hora: llega como medianoche UTC.
const TAKEN_DATE = new Intl.DateTimeFormat('es', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

const REQUEST_DATE = new Intl.DateTimeFormat('es', {
  timeZone: CLINIC_TIME_ZONE,
  day: 'numeric',
  month: 'long',
});

function teethList(teeth: number[]): string {
  return LIST.format(teeth.map(String));
}

/** "Pieza 36", "Piezas 36 y 37" o "Toda la boca". */
export function teethLabel(teeth: number[]): string {
  if (teeth.length === 0) {
    return 'Toda la boca';
  }
  return `${teeth.length === 1 ? 'Pieza' : 'Piezas'} ${teethList(teeth)}`;
}

/** "12 oct 2026" */
export function takenDateLabel(xray: Xray): string {
  return TAKEN_DATE.format(new Date(xray.takenDate));
}

/** "Pieza 36 · 12 oct 2026": así se nombra una radiografía en toda la app. */
export function xrayLabel(xray: Xray): string {
  return `${teethLabel(xray.toothNumbers)} · ${takenDateLabel(xray)}`;
}

/** "Falta la radiografía de la pieza 36, pedida el 3 de octubre." */
export function requestLabel(request: PendingXrayRequest): string {
  const date = REQUEST_DATE.format(new Date(request.requestedAt));
  const teeth = request.toothNumbers;
  if (teeth.length === 0) {
    return `Falta una radiografía, pedida el ${date}.`;
  }
  return teeth.length === 1
    ? `Falta la radiografía de la pieza ${teeth[0]}, pedida el ${date}.`
    : `Faltan las radiografías de las piezas ${teethList(teeth)}, pedidas el ${date}.`;
}
