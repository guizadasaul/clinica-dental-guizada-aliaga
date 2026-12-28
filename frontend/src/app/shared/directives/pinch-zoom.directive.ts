import { DestroyRef, Directive, ElementRef, NgZone, afterNextRender, computed, inject, input, signal } from '@angular/core';
import { clampZoom, cornerFor, ratioAt, type Point, type Size } from '../utils/focal-zoom.util';

/** Hasta cuánto se acerca, sobre el tamaño con el que se abre. */
const MAX_ZOOM = 3;
/** Cuánto acerca o aleja cada toque en los botones. */
const BUTTON_STEP = 1.5;
const BUTTON_MS = 200;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

interface Pinch {
  readonly distance: number;
  readonly zoom: number;
  /** La parte del dibujo que quedó debajo de los dedos. */
  readonly ratio: Point;
  readonly size: Size;
  /** Lo que lleva hasta ahora. */
  next: number;
  middle: Point;
  shift: Point;
}

/**
 * Acercar un dibujo con dos dedos, hacia donde están los dedos, y moverlo con
 * uno (el scroll normal del recuadro, que es el host). Entre «entero», lo que
 * entra a lo ancho, y tres veces el tamaño con el que se abre. Mientras se
 * mueven los dedos va con `transform`; al soltar toma su ancho real, así queda
 * nítido y se puede tocar en cualquier acercamiento. Quien la usa pone además
 * botones con `zoomIn()`, `zoomOut()` y `fit()`: no todos pueden usar dos dedos.
 */
@Directive({ selector: '[appPinchZoom]', standalone: true, exportAs: 'appPinchZoom' })
export class PinchZoomDirective {
  /** El dibujo, adentro del recuadro. */
  readonly pinchContent = input.required<HTMLElement>();

  private readonly frame = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly zoom = signal(1);
  private readonly min = signal(1);
  /** Ya se ve entero: no se puede alejar más. */
  readonly atMin = computed(() => this.zoom() <= this.min());
  readonly atMax = computed(() => this.zoom() >= MAX_ZOOM);

  /** Tamaño del dibujo sin acercar. */
  private base: Size = { width: 0, height: 0 };
  private frameWidth = 0;
  private pinch: Pinch | null = null;

  constructor() {
    this.frame.style.touchAction = 'pan-x pan-y';
    const listeners = {
      touchstart: (e: TouchEvent) => this.onTouchStart(e),
      touchmove: (e: TouchEvent) => this.onTouchMove(e),
      touchend: (e: TouchEvent) => this.onTouchEnd(e),
      touchcancel: (e: TouchEvent) => this.onTouchEnd(e),
    };
    const types = Object.keys(listeners) as (keyof typeof listeners)[];
    this.zone.runOutsideAngular(() => {
      for (const type of types) {
        // No pasivo: con dos dedos hay que frenar el scroll y el zoom de la página.
        this.frame.addEventListener(type, listeners[type], { passive: false });
      }
    });
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => {
      for (const type of types) {
        this.frame.removeEventListener(type, listeners[type]);
      }
    });
    afterNextRender(() => {
      this.onFrameResize();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => this.onFrameResize());
        observer.observe(this.frame);
        destroyRef.onDestroy(() => observer.disconnect());
      }
    });
  }

  zoomIn(): void {
    this.zoomFromButton(() => this.zoom() * BUTTON_STEP);
  }

  zoomOut(): void {
    this.zoomFromButton(() => this.zoom() / BUTTON_STEP);
  }

  /** El dibujo entero a la vista. */
  fit(): void {
    this.zoomFromButton(() => this.min());
  }

  /** Al girar el teléfono o cambiar el ancho, vuelve al tamaño con el que se abre. */
  private onFrameResize(): void {
    if (this.frame.clientWidth === this.frameWidth) {
      return;
    }
    this.frameWidth = this.frame.clientWidth;
    this.resize(1);
    this.zoom.set(1);
    this.measure();
  }

  /**
   * El tamaño con el que se abre. Se toma en cada gesto que parte de ahí: al
   * dibujarse la pantalla la imagen todavía no cargó y no tiene alto.
   */
  private measure(): void {
    if (this.zoom() !== 1) {
      return;
    }
    const content = this.pinchContent();
    const { paddingLeft, paddingRight } = getComputedStyle(this.frame);
    const room = this.frame.clientWidth - (Number.parseFloat(paddingLeft) || 0) - (Number.parseFloat(paddingRight) || 0);
    this.base = { width: content.offsetWidth, height: content.offsetHeight };
    this.min.set(this.base.width > 0 && room > 0 ? Math.min(1, room / this.base.width) : 1);
  }

  private onTouchStart(event: TouchEvent): void {
    if (event.touches.length !== 2) {
      return;
    }
    this.measure();
    const middle = middleOf(event.touches);
    const box = this.pinchContent().getBoundingClientRect();
    this.pinch = {
      distance: Math.max(1, distanceOf(event.touches)),
      zoom: this.zoom(),
      ratio: ratioAt(middle, box),
      size: { width: box.width, height: box.height },
      next: this.zoom(),
      middle,
      shift: { x: 0, y: 0 },
    };
  }

  private onTouchMove(event: TouchEvent): void {
    const pinch = this.pinch;
    if (!pinch || event.touches.length !== 2) {
      return;
    }
    if (event.cancelable) {
      event.preventDefault();
    }
    const content = this.pinchContent();
    pinch.middle = middleOf(event.touches);
    pinch.next = clampZoom((pinch.zoom * distanceOf(event.touches)) / pinch.distance, this.min(), MAX_ZOOM);
    const scale = pinch.next / pinch.zoom;
    const size = { width: pinch.size.width * scale, height: pinch.size.height * scale };
    const corner = cornerFor(pinch.middle, pinch.ratio, size);
    // Se mide en cada paso: el recuadro puede seguir con el scroll que traía.
    const box = content.getBoundingClientRect();
    pinch.shift = {
      x: corner.x - (box.left - pinch.shift.x),
      y: corner.y - (box.top - pinch.shift.y),
    };
    content.style.willChange = 'transform';
    content.style.transformOrigin = '0 0';
    content.style.transform = `translate(${pinch.shift.x}px, ${pinch.shift.y}px) scale(${scale})`;
  }

  private onTouchEnd(event: TouchEvent): void {
    const pinch = this.pinch;
    if (!pinch || event.touches.length >= 2) {
      return;
    }
    this.pinch = null;
    const { style } = this.pinchContent();
    style.willChange = '';
    style.transformOrigin = '';
    style.transform = '';
    this.zoomTo(pinch.next, pinch.middle, pinch.ratio);
  }

  /** Los botones acercan hacia el centro de lo que se ve del recuadro. */
  private zoomFromButton(target: () => number): void {
    this.measure();
    const content = this.pinchContent();
    const before = content.getBoundingClientRect();
    const frame = this.frame.getBoundingClientRect();
    const top = Math.max(frame.top, 0);
    const bottom = Math.min(frame.bottom, globalThis.innerHeight);
    const center = { x: frame.left + frame.width / 2, y: (top + bottom) / 2 };
    this.zoomTo(clampZoom(target(), this.min(), MAX_ZOOM), center, ratioAt(center, before));
    if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return;
    }
    const after = content.getBoundingClientRect();
    const from = `translate(${before.left - after.left}px, ${before.top - after.top}px) scale(${before.width / after.width})`;
    content.animate?.(
      [
        { transformOrigin: '0 0', transform: from },
        { transformOrigin: '0 0', transform: 'none' },
      ],
      { duration: BUTTON_MS, easing: EASE_OUT },
    );
  }

  /** Toma el tamaño nuevo y corre el scroll para que `ratio` quede debajo de `at`. */
  private zoomTo(zoom: number, at: Point, ratio: Point): void {
    this.resize(zoom);
    this.zoom.set(zoom);
    const box = this.pinchContent().getBoundingClientRect();
    const corner = cornerFor(at, ratio, box);
    this.frame.scrollLeft += box.left - corner.x;
    this.frame.scrollTop += box.top - corner.y;
  }

  private resize(zoom: number): void {
    const { style } = this.pinchContent();
    style.width = zoom === 1 ? '' : `${this.base.width * zoom}px`;
    style.maxWidth = zoom === 1 ? '' : 'none';
    // Acercado, el recuadro conserva su alto y el dibujo se recorre adentro.
    this.frame.style.maxHeight = zoom > 1 ? `${this.base.height}px` : '';
    this.frame.style.overflow = zoom > 1 ? 'auto' : '';
  }
}

function middleOf([a, b]: TouchList): Point {
  return { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
}

function distanceOf([a, b]: TouchList): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}
