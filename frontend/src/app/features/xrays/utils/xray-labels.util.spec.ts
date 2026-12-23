import { xrayFixture } from '../testing';
import { requestLabel, teethLabel, xrayLabel } from './xray-labels.util';
import { takenDateError } from './taken-date.util';

describe('textos de radiografías', () => {
  it('nombra las piezas, o toda la boca', () => {
    expect(teethLabel([])).toBe('Toda la boca');
    expect(teethLabel([36])).toBe('Pieza 36');
    expect(teethLabel([36, 37, 38])).toBe('Piezas 36, 37 y 38');
  });

  it('la fecha en que se tomó es la que se eligió, sin correrse un día', () => {
    expect(xrayLabel(xrayFixture())).toBe('Pieza 36 · 12 oct 2026');
  });

  it('lo pedido dice qué falta y desde cuándo, en hora de Bolivia', () => {
    const requestedAt = '2026-10-04T02:00:00.000Z';
    expect(requestLabel({ requestedAt, toothNumbers: [36] })).toBe(
      'Falta la radiografía de la pieza 36, pedida el 3 de octubre.',
    );
    expect(requestLabel({ requestedAt, toothNumbers: [36, 46] })).toBe(
      'Faltan las radiografías de las piezas 36 y 46, pedidas el 3 de octubre.',
    );
    expect(requestLabel({ requestedAt, toothNumbers: [] })).toBe(
      'Falta una radiografía, pedida el 3 de octubre.',
    );
  });
});

describe('takenDateError', () => {
  it('pide una fecha, y que no sea futura', () => {
    expect(takenDateError('')).toBe('Elige la fecha en que se tomó.');
    expect(takenDateError('2999-01-01')).toBe('La fecha no puede ser futura.');
    expect(takenDateError('2026-10-12')).toBeNull();
  });
});
