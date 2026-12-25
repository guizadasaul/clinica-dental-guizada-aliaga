import {
  clinicDay,
  clinicWeekday,
  DAY_MS,
  dayLabel,
  nextSundayOffset,
  nextWeekdayOffset,
} from './dates';

/** Mediodía en la clínica de cada día de una semana: del lunes 21 al domingo 27 de diciembre de 2026. */
const WEEK = [21, 22, 23, 24, 25, 26, 27].map(
  (day) => new Date(`2026-12-${day}T12:00:00-04:00`),
);
const [MONDAY, TUESDAY, WEDNESDAY, THURSDAY, FRIDAY, SATURDAY, SUNDAY] = WEEK;

function plus(now: Date, days: number): Date {
  return new Date(now.getTime() + days * DAY_MS);
}

describe('fechas de los datos de los evals', () => {
  describe('clinicDay y clinicWeekday', () => {
    it('dan el día de la clínica, no el de UTC', () => {
      // 02:00 UTC del sábado 26 todavía es viernes 25 a las 22:00 en Bolivia.
      const lateFriday = new Date('2026-12-26T02:00:00Z');

      expect(clinicDay(lateFriday)).toBe('2026-12-25');
      expect(clinicWeekday(lateFriday)).toBe(5);
    });

    it('numeran la semana de domingo (0) a sábado (6)', () => {
      expect(WEEK.map(clinicWeekday)).toEqual([1, 2, 3, 4, 5, 6, 0]);
    });
  });

  describe('nextWeekdayOffset', () => {
    it.each([
      ['lunes', MONDAY, 3, 'jueves'],
      ['martes', TUESDAY, 3, 'viernes'],
      // Miércoles + 3 es sábado: pasa al lunes.
      ['miércoles', WEDNESDAY, 5, 'lunes'],
      // Jueves + 3 es domingo: era el caso que fallaba.
      ['jueves', THURSDAY, 4, 'lunes'],
      ['viernes', FRIDAY, 3, 'lunes'],
      ['sábado', SATURDAY, 3, 'martes'],
      ['domingo', SUNDAY, 3, 'miércoles'],
    ])(
      'desde un %s, tres días después o el primer día hábil que siga',
      (_today, now, offset, weekday) => {
        expect(nextWeekdayOffset(now, 3)).toBe(offset);
        expect(
          new Intl.DateTimeFormat('es', {
            timeZone: 'America/La_Paz',
            weekday: 'long',
          }).format(plus(now, offset)),
        ).toBe(weekday);
      },
    );

    it('nunca cae en sábado ni en domingo, ni antes de lo pedido', () => {
      for (const now of WEEK) {
        for (const minDays of [0, 1, 2, 3, 9]) {
          const offset = nextWeekdayOffset(now, minDays);

          expect(offset).toBeGreaterThanOrEqual(minDays);
          expect(offset - minDays).toBeLessThanOrEqual(2);
          expect([1, 2, 3, 4, 5]).toContain(clinicWeekday(plus(now, offset)));
        }
      }
    });

    it('usa el día de la clínica cuando UTC ya pasó al siguiente', () => {
      // Jueves 24 a las 22:00 en Bolivia (viernes 25 en UTC): +3 es domingo.
      const lateThursday = new Date('2026-12-25T02:00:00Z');

      expect(nextWeekdayOffset(lateThursday, 3)).toBe(4);
    });
  });

  describe('nextSundayOffset', () => {
    it.each([
      ['lunes', MONDAY, 6],
      ['martes', TUESDAY, 5],
      ['miércoles', WEDNESDAY, 4],
      ['jueves', THURSDAY, 3],
      ['viernes', FRIDAY, 2],
      ['sábado', SATURDAY, 1],
      // Un domingo no devuelve hoy: el próximo.
      ['domingo', SUNDAY, 7],
    ])('desde un %s', (_today, now, offset) => {
      expect(nextSundayOffset(now)).toBe(offset);
      expect(clinicWeekday(plus(now, offset))).toBe(0);
    });

    it('nunca coincide con la cita de los datos, que es de lunes a viernes', () => {
      for (const now of WEEK) {
        expect(nextSundayOffset(now)).not.toBe(nextWeekdayOffset(now, 3));
      }
    });
  });

  it('dayLabel escribe el día como una tarjeta', () => {
    expect(dayLabel(SUNDAY)).toBe('27 de diciembre');
    // 02:00 UTC del 1 de enero todavía es 31 de diciembre en la clínica.
    expect(dayLabel(new Date('2027-01-01T02:00:00Z'))).toBe('31 de diciembre');
  });
});
