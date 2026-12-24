import { InvalidActionPayloadError } from '../../domain/ChatActionHandler';
import { PayloadReader } from './payload-reader';

describe('PayloadReader', () => {
  const reader = (payload: Record<string, unknown>) =>
    new PayloadReader('appointment_create', payload);

  it('devuelve cada campo con el tipo que el servicio espera', () => {
    const r = reader({
      patientId: 'p-ana',
      appointmentDatetime: '2026-12-29T14:30:00.000Z',
      durationMinutes: 30,
      walkIn: true,
      notes: 'Trae radiografía',
    });

    expect(r.string('patientId')).toBe('p-ana');
    expect(r.instant('appointmentDatetime')).toBe('2026-12-29T14:30:00.000Z');
    expect(r.integer('durationMinutes')).toBe(30);
    expect(r.flag('walkIn')).toBe(true);
    expect(r.optionalString('notes')).toBe('Trae radiografía');
  });

  it('un campo opcional que no está es undefined, y una marca que no está es false', () => {
    const r = reader({});

    expect(r.optionalString('notes')).toBeUndefined();
    expect(r.flag('walkIn')).toBe(false);
  });

  it.each([
    ['un texto que falta', (r: PayloadReader) => r.string('patientId')],
    ['un texto vacío', (r: PayloadReader) => r.string('empty')],
    ['un texto que es un número', (r: PayloadReader) => r.string('number')],
    [
      'un opcional con otro tipo',
      (r: PayloadReader) => r.optionalString('number'),
    ],
    ['un opcional nulo', (r: PayloadReader) => r.optionalString('nothing')],
    ['una fecha que no lo es', (r: PayloadReader) => r.instant('text')],
    ['un entero que es texto', (r: PayloadReader) => r.integer('text')],
    ['un entero con decimales', (r: PayloadReader) => r.integer('decimal')],
    ['un entero que falta', (r: PayloadReader) => r.integer('missing')],
  ])('corta la ejecución ante %s', (_case, read) => {
    const r = reader({
      empty: '',
      number: 7,
      nothing: null,
      text: 'mañana',
      decimal: 30.5,
    });

    expect(() => read(r)).toThrow(InvalidActionPayloadError);
    expect(() => read(r)).toThrow('appointment_create');
  });

  it('solo un true literal enciende una marca', () => {
    expect(reader({ walkIn: 'true' }).flag('walkIn')).toBe(false);
    expect(reader({ walkIn: 1 }).flag('walkIn')).toBe(false);
  });
});
