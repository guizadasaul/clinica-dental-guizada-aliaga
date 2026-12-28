import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PinchZoomDirective } from './pinch-zoom.directive';

@Component({
  standalone: true,
  imports: [PinchZoomDirective],
  template: `<div class="frame" appPinchZoom [pinchContent]="content"><div #content class="content"></div></div>`,
})
class HostComponent {
  readonly zoom = viewChild.required(PinchZoomDirective);
}

const FRAME = { left: 20, top: 100, width: 350, height: 681 };
const BASE = { width: 700, height: 630 };

/**
 * jsdom no calcula tamaños: el dibujo mide lo que diga su `width`, y se ubica
 * según el scroll del recuadro y su `transform`, como en el navegador.
 */
function setup(frameWidth = FRAME.width, imageLoaded = true) {
  const fixture = TestBed.createComponent(HostComponent);
  const root = fixture.nativeElement as HTMLElement;
  const frame = root.querySelector<HTMLElement>('.frame')!;
  const content = root.querySelector<HTMLElement>('.content')!;
  let width = frameWidth;
  const layoutWidth = () => (content.style.width ? parseFloat(content.style.width) : BASE.width);
  let loaded = true;
  const layoutHeight = () => (loaded ? (layoutWidth() * BASE.height) / BASE.width : 0);
  Object.defineProperty(frame, 'clientWidth', { get: () => width });
  Object.defineProperty(content, 'offsetWidth', { get: layoutWidth });
  Object.defineProperty(content, 'offsetHeight', { get: layoutHeight });
  frame.getBoundingClientRect = () => FRAME as DOMRect;
  content.getBoundingClientRect = () => {
    const match = /translate\((.+)px, (.+)px\) scale\((.+)\)/.exec(content.style.transform);
    const [x, y, scale] = match ? match.slice(1).map(Number) : [0, 0, 1];
    return {
      left: FRAME.left - frame.scrollLeft + x,
      top: FRAME.top - frame.scrollTop + y,
      width: layoutWidth() * scale,
      height: layoutHeight() * scale,
    } as DOMRect;
  };
  loaded = imageLoaded;
  fixture.detectChanges();
  loaded = true;

  const touch = (type: string, ...points: [number, number][]) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'touches', { value: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
    content.dispatchEvent(event);
    return event;
  };
  /** Parte del dibujo (0 a 1) que está debajo de ese punto. */
  const under = (x: number, y: number) => {
    const box = content.getBoundingClientRect();
    return { x: (x - box.left) / box.width, y: (y - box.top) / box.height };
  };
  return {
    zoom: fixture.componentInstance.zoom(),
    frame,
    content,
    touch,
    under,
    layoutWidth,
    resizeFrame: (next: number) => (width = next),
  };
}

describe('PinchZoomDirective', () => {
  let onResize: () => void = () => undefined;
  beforeEach(() => {
    vi.stubGlobal('innerHeight', 844);
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          onResize = callback;
        }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('se abre en su tamaño, sin tocar nada', () => {
    const { zoom, content, frame } = setup();

    expect(content.style.width).toBe('');
    expect(frame.style.maxHeight).toBe('');
    expect(zoom.atMin()).toBe(false);
    expect(zoom.atMax()).toBe(false);
  });

  it('con dos dedos acerca hacia donde están, y al soltar esa parte sigue ahí', () => {
    const { touch, under, content, frame, layoutWidth } = setup();
    frame.scrollLeft = 100;
    touch('touchstart', [150, 300], [250, 300]);
    const before = under(200, 300);

    const move = touch('touchmove', [100, 300], [300, 300]);
    expect(move.defaultPrevented).toBe(true);
    expect(content.style.transform).toContain('scale(2)');
    expect(under(200, 300).x).toBeCloseTo(before.x, 5);

    touch('touchend');
    expect(content.style.transform).toBe('');
    expect(layoutWidth()).toBe(1400);
    // Acercado, el recuadro conserva su alto y se recorre por dentro.
    expect(frame.style.maxHeight).toBe('630px');
    expect(under(200, 300).x).toBeCloseTo(before.x, 5);
    expect(under(200, 300).y).toBeCloseTo(before.y, 5);
  });

  it('si la imagen cargó después de dibujarse la pantalla, el recuadro igual conserva su alto', () => {
    const { zoom, frame } = setup(FRAME.width, false);

    zoom.zoomIn();

    expect(frame.style.maxHeight).toBe('630px');
  });

  it('los dos dedos también mueven el dibujo mientras lo acercan', () => {
    const { touch, under } = setup();
    touch('touchstart', [150, 300], [250, 300]);
    const before = under(200, 300);

    touch('touchmove', [130, 340], [330, 340]);

    expect(under(230, 340).x).toBeCloseTo(before.x, 5);
    expect(under(230, 340).y).toBeCloseTo(before.y, 5);
  });

  it('un dedo es el scroll de siempre', () => {
    const { touch, content } = setup();

    touch('touchstart', [150, 300]);
    const move = touch('touchmove', [90, 300]);
    touch('touchend');

    expect(move.defaultPrevented).toBe(false);
    expect(content.style.transform).toBe('');
    expect(content.style.width).toBe('');
  });

  it('no pasa de tres veces ni de verlo entero', () => {
    const { zoom, touch, layoutWidth } = setup();

    touch('touchstart', [190, 300], [210, 300]);
    touch('touchmove', [20, 300], [370, 300]);
    touch('touchend', [20, 300]);
    expect(layoutWidth()).toBe(BASE.width * 3);
    expect(zoom.atMax()).toBe(true);

    touch('touchstart', [20, 300], [370, 300]);
    touch('touchmove', [190, 300], [210, 300]);
    touch('touchend');
    expect(layoutWidth()).toBe(FRAME.width);
    expect(zoom.atMin()).toBe(true);
  });

  it('los botones acercan, alejan y muestran todo, y se apagan al llegar al límite', () => {
    const { zoom, layoutWidth, frame } = setup();

    zoom.zoomIn();
    expect(layoutWidth()).toBe(1050);
    zoom.zoomIn();
    zoom.zoomIn();
    expect(zoom.atMax()).toBe(true);
    zoom.zoomOut();
    expect(layoutWidth()).toBe(1400);
    zoom.fit();
    expect(layoutWidth()).toBe(FRAME.width);
    expect(frame.style.maxHeight).toBe('');
    expect(zoom.atMin()).toBe(true);
  });

  it('si ya entra entero (tablet), no se puede alejar', () => {
    expect(setup(700).zoom.atMin()).toBe(true);
  });

  it('al cambiar el ancho vuelve al tamaño con el que se abre; si solo cambió el alto, no', () => {
    const { zoom, content, resizeFrame } = setup();
    zoom.zoomIn();

    onResize();
    expect(content.style.width).toBe('1050px');
    resizeFrame(700);
    onResize();

    expect(content.style.width).toBe('');
    expect(zoom.atMin()).toBe(true);
  });

  it('los botones animan desde donde estaba; con movimiento reducido, no', () => {
    const { zoom, content } = setup();
    const animate = vi.fn();
    content.animate = animate;

    zoom.zoomIn();
    expect(animate).toHaveBeenCalledTimes(1);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    zoom.zoomOut();
    expect(animate).toHaveBeenCalledTimes(1);
  });
});
