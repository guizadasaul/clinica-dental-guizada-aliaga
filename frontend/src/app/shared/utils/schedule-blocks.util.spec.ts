import { EMPTY_SCHEDULE_TEXT, scheduleError, summarizeSchedule } from './schedule-blocks.util';

const b = (weekday: number, start: string, end: string) => ({ weekday, start, end });

describe('scheduleError (CLI-191)', () => {
  it('un horario vacío o ordenado es válido', () => {
    expect(scheduleError([])).toBeNull();
    expect(scheduleError([b(1, '08:00', '12:00'), b(1, '14:00', '18:00'), b(2, '08:00', '12:00')])).toBeNull();
  });

  it('dos bloques que se tocan no se solapan', () => {
    expect(scheduleError([b(1, '08:00', '12:00'), b(1, '12:00', '18:00')])).toBeNull();
  });

  it('el mismo rango en días distintos está bien', () => {
    expect(scheduleError([b(1, '08:00', '12:00'), b(2, '08:00', '12:00')])).toBeNull();
  });

  it.each([
    ['inicio igual al fin', [b(1, '09:00', '09:00')]],
    ['inicio después del fin', [b(1, '18:00', '09:00')]],
  ])('rechaza %s', (_, blocks) => {
    expect(scheduleError(blocks)).toContain('inicio');
  });

  it('rechaza bloques del mismo día que se solapan', () => {
    expect(scheduleError([b(1, '08:00', '12:00'), b(1, '11:00', '15:00')])).toContain('solapan');
  });

  it('rechaza un bloque sin hora cargada', () => {
    expect(scheduleError([b(1, '', '12:00')])).toContain('Completa');
  });
});

describe('summarizeSchedule (resumen del horario en "Mi perfil")', () => {
  it('sin bloques no hay líneas, y el texto de respaldo lo dice', () => {
    expect(summarizeSchedule([])).toEqual([]);
    expect(EMPTY_SCHEDULE_TEXT).toBe('Todavía no cargaste tu horario de atención.');
  });

  it('el horario de muestra: agrupa por rango y dice «también de» si los días ya salieron', () => {
    const blocks = [
      ...[1, 2, 3, 4, 5].map((day) => b(day, '08:30', '12:30')),
      b(2, '15:00', '18:00'),
      b(4, '15:00', '18:00'),
      b(6, '09:00', '13:00'),
    ];

    expect(summarizeSchedule(blocks)).toEqual([
      'Lunes a viernes · 08:30 a 12:30',
      'Martes y jueves · también de 15:00 a 18:00',
      'Sábado · 09:00 a 13:00',
    ]);
  });

  it('el orden en que se cargaron los bloques no cambia el resumen', () => {
    const blocks = [
      b(6, '09:00', '13:00'),
      b(4, '15:00', '18:00'),
      ...[5, 4, 3, 2, 1].map((day) => b(day, '08:30', '12:30')),
      b(2, '15:00', '18:00'),
    ];

    expect(summarizeSchedule(blocks)).toEqual([
      'Lunes a viernes · 08:30 a 12:30',
      'Martes y jueves · también de 15:00 a 18:00',
      'Sábado · 09:00 a 13:00',
    ]);
  });

  it('un solo día: sus rangos van juntos con "y", en orden, sin «también»', () => {
    expect(summarizeSchedule([b(2, '15:00', '18:00'), b(2, '08:30', '12:30')])).toEqual([
      'Martes · 08:30 a 12:30 y 15:00 a 18:00',
    ]);
    expect(summarizeSchedule([b(4, '08:00', '10:00'), b(4, '11:00', '13:00'), b(4, '15:00', '18:00')])).toEqual([
      'Jueves · 08:00 a 10:00, 11:00 a 13:00 y 15:00 a 18:00',
    ]);
  });

  it('los días seguidos van en tramos: tres o más de punta a punta, dos con "y"', () => {
    const range = (days: number[]) => days.map((day) => b(day, '09:00', '13:00'));

    expect(summarizeSchedule(range([1, 2, 3]))).toEqual(['Lunes a miércoles · 09:00 a 13:00']);
    expect(summarizeSchedule(range([1, 2]))).toEqual(['Lunes y martes · 09:00 a 13:00']);
    expect(summarizeSchedule(range([1, 2, 3, 5]))).toEqual(['Lunes a miércoles y viernes · 09:00 a 13:00']);
    expect(summarizeSchedule(range([1, 2, 4]))).toEqual(['Lunes, martes y jueves · 09:00 a 13:00']);
  });

  it('días sueltos con el mismo rango van en una línea', () => {
    expect(summarizeSchedule([b(1, '08:00', '12:00'), b(3, '08:00', '12:00'), b(5, '08:00', '12:00')])).toEqual([
      'Lunes, miércoles y viernes · 08:00 a 12:00',
    ]);
    expect(summarizeSchedule([b(4, '15:00', '18:00'), b(2, '15:00', '18:00')])).toEqual([
      'Martes y jueves · 15:00 a 18:00',
    ]);
  });

  it('si solo algunos días de la línea ya salieron, no dice «también»', () => {
    const blocks = [
      ...[1, 2, 3].map((day) => b(day, '08:30', '12:30')),
      b(3, '15:00', '18:00'),
      b(4, '15:00', '18:00'),
    ];

    expect(summarizeSchedule(blocks)).toEqual([
      'Lunes a miércoles · 08:30 a 12:30',
      'Miércoles y jueves · 15:00 a 18:00',
    ]);
  });

  it('el mismo primer día ordena por hora', () => {
    const blocks = [b(1, '15:00', '18:00'), b(1, '08:00', '12:00'), b(2, '08:00', '12:00')];

    expect(summarizeSchedule(blocks)).toEqual([
      'Lunes y martes · 08:00 a 12:00',
      'Lunes · también de 15:00 a 18:00',
    ]);
  });

  it('la semana empieza el lunes: el domingo va al final y se junta con el sábado', () => {
    const blocks = [b(0, '09:00', '13:00'), b(6, '09:00', '13:00'), b(1, '08:00', '12:00')];

    expect(summarizeSchedule(blocks)).toEqual(['Lunes · 08:00 a 12:00', 'Sábado y domingo · 09:00 a 13:00']);
  });

  it('el domingo solo va en la última línea', () => {
    expect(summarizeSchedule([b(0, '09:00', '12:00'), b(3, '16:00', '19:00')])).toEqual([
      'Miércoles · 16:00 a 19:00',
      'Domingo · 09:00 a 12:00',
    ]);
  });

  it('la semana completa con las mismas horas es una sola línea', () => {
    const blocks = [0, 1, 2, 3, 4, 5, 6].map((day) => b(day, '08:00', '12:00'));

    expect(summarizeSchedule(blocks)).toEqual(['Lunes a domingo · 08:00 a 12:00']);
  });

  it('un bloque sin hora cargada no se cuenta, y uno repetido cuenta una vez', () => {
    expect(summarizeSchedule([b(1, '', '12:00'), b(2, '08:00', '12:00')])).toEqual(['Martes · 08:00 a 12:00']);
    expect(summarizeSchedule([b(2, '08:00', '12:00'), b(2, '08:00', '12:00')])).toEqual(['Martes · 08:00 a 12:00']);
  });
});
