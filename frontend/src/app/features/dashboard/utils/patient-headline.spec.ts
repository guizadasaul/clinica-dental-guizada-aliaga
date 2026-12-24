import { patientHeadline } from './patient-headline';

describe('patientHeadline', () => {
  // 24 de septiembre, 09:00 en Bolivia.
  const NOW = new Date('2026-09-24T13:00:00Z');

  it.each([
    ['2026-09-24T19:30:00Z', 'Tu próxima cita es hoy a las 15:30.'],
    ['2026-09-25T14:00:00Z', 'Tu próxima cita es mañana a las 10:00.'],
    ['2026-09-29T14:00:00Z', 'Tu próxima cita es el martes 29 de septiembre a las 10:00.'],
    // Ya es 26 en UTC, pero en la clínica sigue siendo 25.
    ['2026-09-26T01:00:00Z', 'Tu próxima cita es mañana a las 21:00.'],
  ])('%s', (iso, text) => {
    expect(patientHeadline(iso, NOW)).toBe(text);
  });

  it('sin citas, lo dice', () => {
    expect(patientHeadline(null, NOW)).toBe('No tienes citas programadas.');
  });
});
