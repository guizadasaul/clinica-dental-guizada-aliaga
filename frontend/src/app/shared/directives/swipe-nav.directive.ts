import {
  DestroyRef,
  Directive,
  ElementRef,
  Injector,
  afterNextRender,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import { SwipeGesture } from '../utils/swipe-gesture.util';

/** Cuánto se mueve el dedo antes de decidir si desliza de costado o hace scroll. */
const AXIS_LOCK_PX = 10;
/** En los bordes de la pantalla el teléfono tiene su propio gesto de volver atrás. */
const SCREEN_EDGE_PX = 24;
/** Parte del ancho que tiene que recorrer (contando el impulso) para cambiar. */
const COMMIT_RATIO = 0.4;
/** Cuánto seguiría un dedo que suelta a 1 px/ms: el mismo freno que un scroll. */
const MOMENTUM_MS = 499;
/** Un dedo que se quedó quieto antes de soltar ya no lleva impulso. */
const PAUSE_MS = 100;
/** El clic que llega justo después de deslizar no es un toque. */
const GHOST_CLICK_MS = 350;
const ENTER_PX = 48;
const ENTER_MS = 180;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/** Al navegador le quedan el scroll vertical y el zoom con dos dedos. */
const TOUCH_ACTION = 'pan-y pinch-zoom';

type Phase = 'idle' | 'deciding' | 'dragging';

/**
 * Deslizar de costado con el dedo para pasar a lo anterior o a lo siguiente
 * (los días de la agenda). `swipeContent` sigue al dedo, y lo nuevo entra desde
 * ese lado. El scroll vertical sigue igual. Es un atajo: donde se use tiene que
 * haber también botones. El host necesita `overflow: hidden`.
 */
@Directive({
  selector: '[appSwipeNav]',
  standalone: true,
  host: {
    '(pointerdown)': 'onDown($event)',
    '(pointermove)': 'onMove($event)',
    '(pointerup)': 'onUp($event)',
    '(pointercancel)': 'onCancel()',
  },
})
export class SwipeNavDirective {
  /** Lo que se mueve con el dedo. */
  readonly swipeContent = input.required<HTMLElement>();
  readonly swipePrevious = output<void>();
  readonly swipeNext = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private readonly gesture = new SwipeGesture();
  private phase: Phase = 'idle';
  private startX = 0;
  private startY = 0;
  private lastMoveAt = 0;
  private draggedAt = -Infinity;

  constructor() {
    // En la fase de captura: antes de que el clic llegue a la cita o a la franja.
    const swallow = (event: Event) => {
      if (performance.now() - this.draggedAt < GHOST_CLICK_MS) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    this.host.addEventListener('click', swallow, true);
    inject(DestroyRef).onDestroy(() => this.host.removeEventListener('click', swallow, true));
    this.host.style.touchAction = TOUCH_ACTION;
    // También en el contenido: si hace scroll propio, el del host no le llega.
    effect(() => {
      this.swipeContent().style.touchAction = TOUCH_ACTION;
    });
  }

  protected onDown(event: PointerEvent): void {
    if (!event.isPrimary) {
      // Un segundo dedo: está acercando la página, no deslizando.
      this.onCancel();
      return;
    }
    const width = globalThis.innerWidth;
    const atEdge = event.clientX < SCREEN_EDGE_PX || event.clientX > width - SCREEN_EDGE_PX;
    if (event.pointerType === 'mouse' || atEdge) {
      return;
    }
    this.phase = 'deciding';
    this.startX = event.clientX;
    this.startY = event.clientY;
    this.draggedAt = -Infinity;
    this.gesture.start(event);
  }

  protected onMove(event: PointerEvent): void {
    if (this.phase === 'idle' || !event.isPrimary) {
      return;
    }
    this.gesture.move(event);
    this.lastMoveAt = performance.now();
    const dx = event.clientX - this.startX;
    if (this.phase === 'deciding' && !this.decide(dx, event)) {
      return;
    }
    if (!reducedMotion()) {
      const { style } = this.swipeContent();
      style.transition = 'none';
      style.transform = `translateX(${dx}px)`;
    }
  }

  protected onUp(event: PointerEvent): void {
    const dragging = this.phase === 'dragging';
    const end = this.gesture.end(event);
    if (!dragging || !end) {
      this.phase = 'idle';
      return;
    }
    this.phase = 'idle';
    this.draggedAt = performance.now();
    const velocity = performance.now() - this.lastMoveAt > PAUSE_MS ? 0 : end.velocity;
    const landing = end.netDx + velocity * MOMENTUM_MS;
    const goes = Math.abs(landing) > this.host.clientWidth * COMMIT_RATIO && landing * end.netDx > 0;
    if (!goes) {
      this.settle();
      return;
    }
    const direction = end.netDx < 0 ? 1 : -1;
    this.clear();
    if (direction === 1) {
      this.swipeNext.emit();
    } else {
      this.swipePrevious.emit();
    }
    this.enterFrom(direction);
  }

  /** El navegador se quedó con el gesto (scroll, zoom) o entró otro dedo. */
  protected onCancel(): void {
    if (this.phase === 'dragging') {
      this.settle();
    }
    this.phase = 'idle';
  }

  /** true cuando ya se sabe que va de costado; si va hacia arriba o abajo, es scroll y se suelta. */
  private decide(dx: number, event: PointerEvent): boolean {
    const dy = event.clientY - this.startY;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < AXIS_LOCK_PX) {
      return false;
    }
    if (Math.abs(dy) >= Math.abs(dx)) {
      this.phase = 'idle';
      return false;
    }
    this.phase = 'dragging';
    try {
      // Recién acá: capturar antes se comería los toques de adentro.
      this.host.setPointerCapture(event.pointerId);
    } catch {
      // El puntero ya no está activo: el gesto sigue sin captura.
    }
    return true;
  }

  private clear(): void {
    const { style } = this.swipeContent();
    style.transition = '';
    style.transform = '';
  }

  /** No alcanzó: vuelve a su lugar desde donde lo soltó el dedo. */
  private settle(): void {
    const content = this.swipeContent();
    const from = content.style.transform;
    this.clear();
    if (from) {
      animate(content, [{ transform: from }, { transform: 'none' }]);
    }
  }

  private enterFrom(direction: 1 | -1): void {
    if (reducedMotion()) {
      return;
    }
    const content = this.swipeContent();
    afterNextRender(
      () =>
        animate(content, [
          { transform: `translateX(${direction * ENTER_PX}px)`, opacity: 0 },
          { transform: 'none', opacity: 1 },
        ]),
      { injector: this.injector },
    );
  }
}

function animate(element: HTMLElement, frames: Keyframe[]): void {
  element.animate?.(frames, { duration: ENTER_MS, easing: EASE_OUT });
}

function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
