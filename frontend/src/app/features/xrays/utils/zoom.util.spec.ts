import { FIT, MAX_SCALE, panBy, zoomAt } from './zoom.util';

const STAGE = { width: 400, height: 200 };

describe('zoom del visor', () => {
  it('acerca dejando quieto el punto señalado', () => {
    const view = zoomAt(FIT, 2, { x: 100, y: 50 }, STAGE);

    // El punto que estaba en (100, 50) sigue ahí: escala * punto + desplazamiento.
    expect(view).toEqual({ scale: 2, x: -100, y: -50 });
  });

  it('no pasa del máximo ni baja de la imagen entera', () => {
    expect(zoomAt(FIT, 100, { x: 0, y: 0 }, STAGE).scale).toBe(MAX_SCALE);
    expect(zoomAt({ scale: 2, x: 80, y: 10 }, 0.1, { x: 0, y: 0 }, STAGE)).toEqual(FIT);
  });

  it('la imagen no se puede arrastrar fuera de la vista', () => {
    expect(panBy({ scale: 2, x: 0, y: 0 }, 1000, -1000, STAGE)).toEqual({
      scale: 2,
      x: 200,
      y: -100,
    });
    expect(panBy(FIT, 50, 50, STAGE)).toEqual(FIT);
  });
});
