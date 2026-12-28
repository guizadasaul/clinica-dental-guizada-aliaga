export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Un dibujo en la pantalla: su esquina y su tamaño, como getBoundingClientRect(). */
export interface Box extends Size {
  readonly left: number;
  readonly top: number;
}

/** Qué parte del dibujo (de 0 a 1 en cada eje) está debajo de ese punto de la pantalla. */
export function ratioAt(point: Point, box: Box): Point {
  return {
    x: box.width > 0 ? (point.x - box.left) / box.width : 0,
    y: box.height > 0 ? (point.y - box.top) / box.height : 0,
  };
}

/** Dónde va la esquina del dibujo, con su tamaño nuevo, para que esa parte siga debajo del punto. */
export function cornerFor(point: Point, ratio: Point, size: Size): Point {
  return { x: point.x - ratio.x * size.width, y: point.y - ratio.y * size.height };
}

export function clampZoom(zoom: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, zoom));
}
