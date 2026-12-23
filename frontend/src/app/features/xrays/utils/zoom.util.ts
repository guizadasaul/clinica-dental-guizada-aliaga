/** Cómo se ve la imagen en el visor: escala y desplazamiento desde el centro, en px. */
export interface ZoomView {
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface StageSize {
  readonly width: number;
  readonly height: number;
}

/** La imagen entera, sin acercar. */
export const FIT: ZoomView = { scale: 1, x: 0, y: 0 };
export const MAX_SCALE = 8;

function clamp(value: number, limit: number): number {
  return Math.min(limit, Math.max(-limit, value));
}

/** Que la imagen no se pueda arrastrar fuera de la vista. */
function keepInside(view: ZoomView, stage: StageSize): ZoomView {
  if (view.scale <= 1) {
    return FIT;
  }
  return {
    scale: view.scale,
    x: clamp(view.x, (stage.width * (view.scale - 1)) / 2),
    y: clamp(view.y, (stage.height * (view.scale - 1)) / 2),
  };
}

/** Acerca o aleja dejando quieto el punto `at`, medido desde el centro del visor. */
export function zoomAt(view: ZoomView, factor: number, at: Point, stage: StageSize): ZoomView {
  const scale = Math.min(MAX_SCALE, Math.max(1, view.scale * factor));
  const ratio = scale / view.scale;
  return keepInside(
    { scale, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio },
    stage,
  );
}

export function panBy(view: ZoomView, dx: number, dy: number, stage: StageSize): ZoomView {
  return keepInside({ scale: view.scale, x: view.x + dx, y: view.y + dy }, stage);
}
