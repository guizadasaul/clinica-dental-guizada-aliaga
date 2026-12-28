import { clampZoom, cornerFor, ratioAt } from './focal-zoom.util';

describe('focal-zoom', () => {
  const box = { left: -100, top: 50, width: 800, height: 400 };

  it('dice qué parte del dibujo está debajo del dedo', () => {
    expect(ratioAt({ x: 100, y: 150 }, box)).toEqual({ x: 0.25, y: 0.25 });
    expect(ratioAt({ x: 10, y: 10 }, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0, y: 0 });
  });

  it.each([0.5, 1, 1.7, 3])('a %s veces, esa parte sigue debajo del dedo', (zoom) => {
    const finger = { x: 137, y: 222 };
    const ratio = ratioAt(finger, box);
    const size = { width: box.width * zoom, height: box.height * zoom };

    const corner = cornerFor(finger, ratio, size);
    const after = ratioAt(finger, { left: corner.x, top: corner.y, ...size });

    expect(after.x).toBeCloseTo(ratio.x, 10);
    expect(after.y).toBeCloseTo(ratio.y, 10);
  });

  it('no pasa de los límites', () => {
    expect([0.1, 1.4, 9].map((zoom) => clampZoom(zoom, 0.5, 3))).toEqual([0.5, 1.4, 3]);
  });
});
