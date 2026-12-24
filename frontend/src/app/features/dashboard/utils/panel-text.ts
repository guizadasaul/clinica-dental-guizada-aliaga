import { CLINIC_TIME_ZONE, clinicToday } from '../../../shared/utils/clinic-date.util';

/** Las cantidades van en palabras hasta diez; desde 11, en cifras. */
const WORDS_UP_TO = 10;
const NOON_HOUR = 12;
const EVENING_HOUR = 19;

export const NUMBER_WORDS = [
  'cero',
  'uno',
  'dos',
  'tres',
  'cuatro',
  'cinco',
  'seis',
  'siete',
  'ocho',
  'nueve',
  'diez',
];

/** `one` es la forma de 1 que pide la frase: "una" cita, "un" paciente, "uno" no asistió. */
export function countWord(count: number, one: string): string {
  if (count === 1) {
    return one;
  }
  return count <= WORDS_UP_TO ? NUMBER_WORDS[count] : String(count);
}

/** "Buenos días", "Buenas tardes" o "Buenas noches" según la hora de la clínica (0 a 23). */
export function greetingAtHour(hour: number): string {
  if (hour < NOON_HOUR) {
    return 'Buenos días';
  }
  return hour < EVENING_HOUR ? 'Buenas tardes' : 'Buenas noches';
}

const CLINIC_HOUR = new Intl.DateTimeFormat('en-GB', { timeZone: CLINIC_TIME_ZONE, hour: '2-digit', hour12: false });
const LONG_DATE = new Intl.DateTimeFormat('es-BO', {
  timeZone: 'UTC',
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

/** "jueves 24 de diciembre", de una fecha "AAAA-MM-DD". */
export function longDate(date: string): string {
  return LONG_DATE.format(new Date(`${date}T00:00:00Z`)).replace(',', '');
}

/** La línea chica de los inicios: "Buenos días, María · jueves 24 de diciembre". */
export function helloLine(name: string, now: Date = new Date()): string {
  return `${greetingAtHour(Number(CLINIC_HOUR.format(now)))}, ${name} · ${longDate(clinicToday(now))}`;
}

/** "María Fernanda Quispe" → "María"; sin nombre, `fallback`. */
export function firstNameOf(displayName: string | null | undefined, fallback: string): string {
  return displayName?.trim().split(/\s+/)[0] || fallback;
}
