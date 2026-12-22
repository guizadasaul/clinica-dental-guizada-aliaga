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

/** Un rango horario ("08:30 a 12:30") y los días que lo tienen, en el orden de la semana. */
interface RangeDays {
  start: string;
  end: string;
  /** Posiciones en WEEK_ORDER (0 = lunes … 6 = domingo), sin repetir y en orden. */
  days: number[];
}

/** Una línea del resumen: los mismos días con uno o más rangos. */
interface ScheduleLine {
  days: number[];
  ranges: RangeDays[];
}

/** "a", "a y b", "a, b y c". */
function joinWithAnd(parts: readonly string[]): string {
  if (parts.length <= 1) {
    return parts.join('');
  }
  return `${parts.slice(0, -1).join(', ')} y ${parts.at(-1)}`;
}

/** Cada rango con los días que lo tienen; un bloque sin hora cargada no cuenta. */
function rangesWithDays(blocks: readonly ScheduleBlock[]): RangeDays[] {
  const byRange = new Map<string, RangeDays>();
  for (const block of blocks) {
    const position = WEEK_ORDER.indexOf(block.weekday);
    if (!block.start || !block.end || position < 0) {
      continue;
    }
    const key = `${block.start}-${block.end}`;
    const range = byRange.get(key) ?? { start: block.start, end: block.end, days: [] };
    if (!range.days.includes(position)) {
      range.days.push(position);
    }
    byRange.set(key, range);
  }
  const ranges = [...byRange.values()];
  for (const range of ranges) {
    range.days.sort((a, b) => a - b);
  }
  return ranges;
}

/** Junta en una línea los rangos que tienen exactamente los mismos días. */
function linesOf(ranges: readonly RangeDays[]): ScheduleLine[] {
  const byDays = new Map<string, ScheduleLine>();
  for (const range of ranges) {
    const key = range.days.join(',');
    const line = byDays.get(key) ?? { days: range.days, ranges: [] };
    line.ranges.push(range);
    byDays.set(key, line);
  }
  const lines = [...byDays.values()];
  for (const line of lines) {
    line.ranges.sort((a, b) => minutesOf(a.start) - minutesOf(b.start));
  }
  return lines;
}

/** Primero la que arranca más temprano en la semana; con el mismo día, la de más temprano. */
function compareLines(a: ScheduleLine, b: ScheduleLine): number {
  const byDay = a.days[0] - b.days[0];
  return byDay === 0 ? minutesOf(a.ranges[0].start) - minutesOf(b.ranges[0].start) : byDay;
}

/** Días seguidos de la semana en tramos: [0, 1, 2, 4] → [[0, 1, 2], [4]]. */
function consecutiveRuns(days: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const day of days) {
    const run = runs.at(-1);
    if (run?.at(-1) === day - 1) {
      run.push(day);
    } else {
      runs.push([day]);
    }
  }
  return runs;
}

function dayName(position: number): string {
  return WEEKDAY_LABELS[WEEK_ORDER[position]].toLowerCase();
}

/**
 * "Martes", "Lunes y martes", "Lunes a miércoles", "Martes y jueves" o "Lunes
 * a miércoles y viernes": un tramo de tres días o más se nombra de punta a
 * punta; uno de dos, con sus dos días.
 */
function daysLabel(days: readonly number[]): string {
  const parts = consecutiveRuns(days).flatMap((run) =>
    run.length >= 3
      ? [`${dayName(run[0])} a ${dayName(run.at(-1) ?? run[0])}`]
      : run.map((day) => dayName(day)),
  );
  const text = joinWithAnd(parts);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * El horario semanal en texto, para leerlo sin abrir el editor. Agrupa por
 * rango horario: cada rango con los días que lo tienen, y los rangos con los
 * mismos días van en una línea ("Martes · 08:30 a 12:30 y 15:00 a 18:00").
 * Si cada día de la línea ya salió en una línea anterior, las horas llevan
 * «también de» ("Martes y jueves · también de 15:00 a 18:00"). Las líneas van
 * por el primer día de la semana (el lunes primero, el domingo al final) y
 * después por hora. Sin bloques devuelve una lista vacía: quien lo muestra
 * pone EMPTY_SCHEDULE_TEXT.
 */
export function summarizeSchedule(blocks: readonly ScheduleBlock[]): string[] {
  const lines = linesOf(rangesWithDays(blocks));
  lines.sort(compareLines);
  const shown = new Set<number>();
  const text: string[] = [];
  for (const line of lines) {
    const again = line.days.every((day) => shown.has(day));
    for (const day of line.days) {
      shown.add(day);
    }
    const hours = joinWithAnd(line.ranges.map((range) => `${range.start} a ${range.end}`));
    text.push(`${daysLabel(line.days)} · ${again ? 'también de ' : ''}${hours}`);
  }
  return text;
}
