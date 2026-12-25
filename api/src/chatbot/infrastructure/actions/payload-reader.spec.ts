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

  describe('montos, listas y datos que pueden no existir', () => {
    it('devuelve cada uno con el tipo que el servicio espera', () => {
      const r = reader({
        priceCharged: 250.5,
        expectedBob: 3480,
        expectedLineTotal: 0,
        quoteId: null,
        lineKey: 'i-1',
        lineKeys: ['i-1', 'i-2'],
        teeth: [16, 26],
        surfaces: ['occlusal'],
        none: [],
      });

      expect(r.amount('priceCharged')).toBe(250.5);
      expect(r.optionalAmount('expectedBob')).toBe(3480);
      expect(r.optionalAmount('missing')).toBeUndefined();
      expect(r.nonNegative('expectedLineTotal')).toBe(0);
      expect(r.nullableString('quoteId')).toBeNull();
      expect(r.nullableString('lineKey')).toBe('i-1');
      expect(r.strings('lineKeys')).toEqual(['i-1', 'i-2']);
      expect(r.integers('teeth')).toEqual([16, 26]);
      expect(r.optionalStrings('surfaces')).toEqual(['occlusal']);
      expect(r.optionalStrings('missing')).toBeUndefined();
      expect(r.integers('none')).toEqual([]);
    });

    it.each([
      ['un monto cero', (r: PayloadReader) => r.amount('zero')],
      ['un monto negativo', (r: PayloadReader) => r.amount('negative')],
      ['un monto que es texto', (r: PayloadReader) => r.amount('text')],
      ['un monto infinito', (r: PayloadReader) => r.amount('infinite')],
      ['un monto que falta', (r: PayloadReader) => r.amount('missing')],
      [
        'un monto opcional con otro tipo',
        (r: PayloadReader) => r.optionalAmount('text'),
      ],
      ['un total negativo', (r: PayloadReader) => r.nonNegative('negative')],
      ['un total que falta', (r: PayloadReader) => r.nonNegative('missing')],
      ['un total que no es número', (r: PayloadReader) => r.nonNegative('nan')],
      [
        'un dato que falta donde se esperaba texto o null',
        (r: PayloadReader) => r.nullableString('missing'),
      ],
      [
        'un número donde se esperaba texto o null',
        (r: PayloadReader) => r.nullableString('zero'),
      ],
      ['una lista que es texto', (r: PayloadReader) => r.strings('text')],
      ['una lista con un vacío', (r: PayloadReader) => r.strings('withEmpty')],
      ['una lista con un número', (r: PayloadReader) => r.strings('mixed')],
      [
        'una lista opcional con otro tipo',
        (r: PayloadReader) => r.optionalStrings('zero'),
      ],
      ['piezas que no son una lista', (r: PayloadReader) => r.integers('zero')],
      ['piezas como texto', (r: PayloadReader) => r.integers('mixed')],
      ['una pieza con decimales', (r: PayloadReader) => r.integers('decimals')],
    ])('corta la ejecución ante %s', (_case, read) => {
      const r = reader({
        zero: 0,
        negative: -1,
        text: '250',
        infinite: Number.POSITIVE_INFINITY,
        nan: Number.NaN,
        withEmpty: ['i-1', ''],
        mixed: ['16', 26],
        decimals: [16.5],
      });

      expect(() => read(r)).toThrow(InvalidActionPayloadError);
    });
  });

  describe('datos anidados y valores de una lista cerrada', () => {
    const nested = reader({
      changes: { phone: '+59171234567', zona: '' },
      previous: { phone: null },
      findings: [{ diagnosisCode: 'endodoncia', toothNumbers: [21] }, {}],
      channel: 'email',
      teeth: [16],
    });

    it('un objeto anidado se lee con las mismas comprobaciones', () => {
      const changes = nested.object('changes');

      expect(changes.keys()).toEqual(['phone', 'zona']);
      expect(changes.string('phone')).toBe('+59171234567');
      expect(() => changes.string('zona')).toThrow(InvalidActionPayloadError);
      expect(() => changes.string('zona')).toThrow('appointment_create');
    });

    it('una lista de objetos da un lector por cada uno', () => {
      const [first, second] = nested.objects('findings');

      expect(first.string('diagnosisCode')).toBe('endodoncia');
      expect(first.optionalIntegers('toothNumbers')).toEqual([21]);
      expect(second.optionalIntegers('toothNumbers')).toBeUndefined();
      expect(() => second.string('diagnosisCode')).toThrow(
        InvalidActionPayloadError,
      );
    });

    it('un dato de la ficha puede ser null o estar vacío, pero tiene que estar', () => {
      expect(nested.object('previous').nullableText('phone')).toBeNull();
      expect(nested.object('changes').nullableText('zona')).toBe('');
      expect(() => nested.object('previous').nullableText('zona')).toThrow(
        InvalidActionPayloadError,
      );
    });

    it('un valor de una lista cerrada vuelve con su tipo', () => {
      expect(nested.oneOf('channel', ['email', 'whatsapp'])).toBe('email');
      expect(nested.optionalOneOf('channel', ['email'])).toBe('email');
      expect(nested.optionalOneOf('missing', ['email'])).toBeUndefined();
    });

    it.each([
      ['un objeto que falta', (r: PayloadReader) => r.object('missing')],
      ['un objeto que es una lista', (r: PayloadReader) => r.object('teeth')],
      ['un objeto que es texto', (r: PayloadReader) => r.object('channel')],
      ['una lista de objetos que falta', (r: PayloadReader) => r.objects('x')],
      [
        'una lista de objetos con otra cosa adentro',
        (r: PayloadReader) => r.objects('teeth'),
      ],
      [
        'una lista de objetos que es un objeto',
        (r: PayloadReader) => r.objects('changes'),
      ],
      [
        'un valor fuera de la lista cerrada',
        (r: PayloadReader) => r.oneOf('channel', ['whatsapp']),
      ],
      [
        'un opcional fuera de la lista cerrada',
        (r: PayloadReader) => r.optionalOneOf('channel', ['whatsapp']),
      ],
      [
        'piezas opcionales con otro tipo',
        (r: PayloadReader) => r.optionalIntegers('channel'),
      ],
      [
        'un número donde iba un dato de la ficha',
        (r: PayloadReader) => r.nullableText('teeth'),
      ],
    ])('corta la ejecución ante %s', (_case, read) => {
      expect(() => read(nested)).toThrow(InvalidActionPayloadError);
    });
  });
});
