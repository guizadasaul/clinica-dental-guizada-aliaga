/** Un tramo de atención de un día de la semana (0 = domingo … 6 = sábado), "HH:MM". */
export interface ScheduleBlock {
  weekday: number;
  start: string;
  end: string;
}

export const WEEKDAY_LABELS = [
  'Domingo',
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
];

function minutesOf(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Espejo de IsValidSchedule (api/src/admin/infrastructure/http/dto/schedule-block.dto.ts,
 * CLI-191): en cada bloque el inicio va antes del fin y los bloques de un mismo
 * día no se solapan (que se toquen está bien). Devuelve el mensaje o null.
 */
export function scheduleError(blocks: readonly ScheduleBlock[]): string | null {
  const byDay = new Map<number, [number, number][]>();
  for (const block of blocks) {
    if (!block.start || !block.end) {
      return 'Completa la hora de inicio y de fin de cada bloque.';
    }
    const start = minutesOf(block.start);
    const end = minutesOf(block.end);
    if (start >= end) {
      return 'En cada bloque la hora de inicio tiene que ser anterior a la de fin.';
    }
    const day = byDay.get(block.weekday) ?? [];
    if (day.some(([s, e]) => start < e && s < end)) {
      return 'Hay bloques del mismo día que se solapan.';
    }
    day.push([start, end]);
    byDay.set(block.weekday, day);
  }
  return null;
}

/** Lunes primero, como se lee la semana en la agenda; el domingo cierra. */
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Lo que se muestra cuando el doctor aún no tiene ningún bloque cargado. */
export const EMPTY_SCHEDULE_TEXT = 'Todavía no cargaste tu horario de atención.';

/** Días seguidos que atienden en las mismas horas. */
interface DayRun {
  days: number[];
  hours: string;
}

/** "a", "a y b", "a, b y c". */
function joinWithAnd(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts.join('');
  }
  return `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
}

/** Los tramos de un día en texto y en orden ("08:30 a 12:30 y 15:00 a 18:00"), o "" si no atiende. */
function hoursOfDay(blocks: readonly ScheduleBlock[], weekday: number): string {
  const ranges = blocks.filter((b) => b.weekday === weekday && b.start && b.end);
  const ordered = [...ranges];
  ordered.sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
  return joinWithAnd(ordered.map((b) => `${b.start} a ${b.end}`));
}

function dayRuns(blocks: readonly ScheduleBlock[]): DayRun[] {
  const runs: DayRun[] = [];
  // Las horas del día anterior; "" si no atendía: un día sin atención corta el tramo.
  let previous = '';
  for (const weekday of WEEK_ORDER) {
    const hours = hoursOfDay(blocks, weekday);
    const open = runs.at(-1);
    if (open && hours !== '' && hours === previous) {
      open.days.push(weekday);
    } else if (hours !== '') {
      runs.push({ days: [weekday], hours });
    }
    previous = hours;
  }
  return runs;
}

/** "Martes", "Lunes y martes" o "Lunes a miércoles". */
function daysLabel(days: readonly number[]): string {
  const first = WEEKDAY_LABELS[days[0]];
  if (days.length === 1) {
    return first;
  }
  const last = WEEKDAY_LABELS[days.at(-1) ?? days[0]].toLowerCase();
  return days.length === 2 ? `${first} y ${last}` : `${first} a ${last}`;
}

/**
 * El horario semanal en texto, para leerlo sin abrir el editor: una línea por
 * tramo de días seguidos con las mismas horas ("Lunes a miércoles · 08:30 a
 * 12:30"; un día solo: "Martes · 08:30 a 12:30 y 15:00 a 18:00"). Sin bloques
 * devuelve una lista vacía: quien lo muestra pone EMPTY_SCHEDULE_TEXT.
 */
export function summarizeSchedule(blocks: readonly ScheduleBlock[]): string[] {
  return dayRuns(blocks).map((run) => `${daysLabel(run.days)} · ${run.hours}`);
}
