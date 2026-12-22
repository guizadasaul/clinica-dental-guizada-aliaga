import { CUSTOM_DOCTOR_COLOR_NAME, DOCTOR_COLOR_PALETTE, doctorColorName } from './doctor-colors';

describe('doctorColorName', () => {
  it.each([
    ['#2563eb', 'Azul'],
    ['#db2777', 'Rosa'],
    ['#16a34a', 'Verde'],
    ['#ea580c', 'Naranja'],
    ['#7c3aed', 'Violeta'],
    ['#0891b2', 'Turquesa'],
    ['#ca8a04', 'Mostaza'],
    ['#dc2626', 'Rojo'],
  ])('%s se llama %s', (color, name) => {
    expect(doctorColorName(color)).toBe(name);
  });

  it('cada color de la paleta tiene un nombre propio', () => {
    const names = DOCTOR_COLOR_PALETTE.map((color) => doctorColorName(color));

    expect(names).not.toContain(CUSTOM_DOCTOR_COLOR_NAME);
    expect(new Set(names).size).toBe(DOCTOR_COLOR_PALETTE.length);
  });

  it('no distingue mayúsculas ni espacios alrededor', () => {
    expect(doctorColorName(' #DB2777 ')).toBe('Rosa');
  });

  it('un color fuera de la paleta es "Color a medida"', () => {
    expect(doctorColorName('#123456')).toBe('Color a medida');
    expect(doctorColorName('')).toBe(CUSTOM_DOCTOR_COLOR_NAME);
  });
});
