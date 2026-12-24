import { teethLabel } from './doctor-common';

describe('teethLabel', () => {
  // Con el número suelto ({ teeth: [16], pendingBob: 50 }) el modelo real
  // escribió «resina 16 Bs.»: la palabra va pegada al número.
  it('una pieza: la palabra en singular junto al número', () => {
    expect(teethLabel([16])).toBe('pieza 16');
  });

  it('varias piezas: en plural y separadas por comas', () => {
    expect(teethLabel([16, 26, 36])).toBe('piezas 16, 26, 36');
  });
});
