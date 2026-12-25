/**
 * Fechas de los datos de los evals, siempre en el día de la clínica
 * (America/La_Paz es UTC-4 fijo, sin horario de verano). Son funciones puras:
 * reciben «ahora» para poder probarlas con cualquier día de la semana.
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
const CLINIC_OFFSET_MS = 4 * 60 * 60 * 1000;
const SUNDAY = 0;
const SATURDAY = 6;

function inClinic(date: Date): Date {
  return new Date(date.getTime() - CLINIC_OFFSET_MS);
}

/** YYYY-MM-DD de ese instante en la clínica. */
export function clinicDay(date: Date): string {
  return inClinic(date).toISOString().slice(0, 10);
}

/** Día de la semana de ese instante en la clínica: 0 domingo … 6 sábado. */
export function clinicWeekday(date: Date): number {
  return inClinic(date).getUTCDay();
}

/**
 * Cuántos días faltan para el primer día de lunes a viernes, contando desde
 * `minDays` días después de `now`. Con «hoy más tres días» a secas, la cita
 * de los datos caía en domingo dos de cada siete días, y los casos de agenda
 * medían otra cosa: qué hace el asistente con un día en que la clínica no
 * atiende.
 */
export function nextWeekdayOffset(now: Date, minDays: number): number {
  let offset = minDays;
  for (;;) {
    const weekday = clinicWeekday(new Date(now.getTime() + offset * DAY_MS));
    if (weekday !== SUNDAY && weekday !== SATURDAY) return offset;
    offset += 1;
  }
}

/** Cuántos días faltan para el próximo domingo: de 1 a 7, nunca hoy. */
export function nextSundayOffset(now: Date): number {
  const untilSunday = (7 - clinicWeekday(now)) % 7;
  return untilSunday === 0 ? 7 : untilSunday;
}

/** Ese día como lo escribe una tarjeta en español: «25 de diciembre». */
export function dayLabel(date: Date): string {
  return new Intl.DateTimeFormat('es', {
    timeZone: 'America/La_Paz',
    day: 'numeric',
    month: 'long',
  }).format(date);
}
