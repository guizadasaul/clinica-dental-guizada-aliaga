import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { SwipeNavDirective } from './swipe-nav.directive';

@Component({
  standalone: true,
  imports: [SwipeNavDirective],
  template: `
    <div class="host" appSwipeNav [swipeContent]="content" (swipePrevious)="log.push('anterior')" (swipeNext)="log.push('siguiente')">
      <div #content class="content"><button type="button" (click)="log.push('toque')">Cita</button></div>
    </div>
  `,
})
class HostComponent {
  readonly log: string[] = [];
}

const WIDTH = 360;
let now = 0;

function setup() {
  const fixture = TestBed.createComponent(HostComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const host = root.querySelector<HTMLElement>('.host')!;
  Object.defineProperty(host, 'clientWidth', { value: WIDTH });
  const content = root.querySelector<HTMLElement>('.content')!;
  const button = root.querySelector('button')!;
  const fire = (type: string, x: number, y = 200, extra: Partial<PointerEventInit> = {}) =>
    button.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        pointerId: 1,
        isPrimary: true,
        pointerType: 'touch',
        clientX: x,
        clientY: y,
        ...extra,
      }),
    );
  /** Baja en `from`, pasa por los puntos (cada `stepMs`) y suelta tras `holdMs`. */
  const drag = (from: number, points: [x: number, y?: number][], stepMs = 40, holdMs = 0) => {
    fire('pointerdown', from);
    for (const [x, y] of points) {
      now += stepMs;
      fire('pointermove', x, y);
    }
    now += holdMs;
    const [x, y] = points.at(-1)!;
    fire('pointerup', x, y);
  };
  return { host, content, button, fire, drag, log: fixture.componentInstance.log };
}

describe('SwipeNavDirective', () => {
  beforeEach(() => {
    now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('innerWidth', 390);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hacia la izquierda pasa a lo siguiente y hacia la derecha a lo anterior', () => {
    const { drag, log } = setup();

    drag(300, [[250], [180], [120]]);
    drag(100, [[150], [220], [280]]);

    expect(log).toEqual(['siguiente', 'anterior']);
  });

  it('el contenido sigue al dedo y al soltar queda en su lugar', () => {
    const { fire, content } = setup();

    fire('pointerdown', 300);
    fire('pointermove', 260);
    expect(content.style.transform).toBe('translateX(-40px)');
    now += 500;
    fire('pointerup', 260);

    expect(content.style.transform).toBe('');
  });

  it('un movimiento corto y rápido alcanza; corto y lento, o con el dedo quieto al final, no', () => {
    const { drag, log } = setup();

    drag(300, [[285], [250]], 40);
    expect(log).toEqual(['siguiente']);
    drag(300, [[285], [250]], 400);
    drag(300, [[285], [250]], 40, 200);
    expect(log).toEqual(['siguiente']);
  });

  it('si al soltar iba de vuelta, no cambia', () => {
    const { drag, log } = setup();

    drag(300, [[120], [170], [260]], 40);

    expect(log).toEqual([]);
  });

  it('hacia arriba o abajo es scroll: no se mueve ni cambia, aunque después vaya de costado', () => {
    const { fire, content, log } = setup();

    fire('pointerdown', 300, 200);
    fire('pointermove', 295, 230);
    fire('pointermove', 100, 240);
    fire('pointerup', 100, 240);

    expect(content.style.transform).toBe('');
    expect(log).toEqual([]);
  });

  it('un toque sigue siendo un toque, pero el clic que llega tras deslizar no abre nada', () => {
    const { fire, button, drag, log } = setup();

    fire('pointerdown', 200);
    fire('pointermove', 204);
    fire('pointerup', 204);
    button.click();
    expect(log).toEqual(['toque']);

    drag(300, [[285], [280]], 400);
    button.click();
    expect(log).toEqual(['toque']);
    now += 1000;
    button.click();
    expect(log).toEqual(['toque', 'toque']);
  });

  it('no se mete con el borde de la pantalla (volver atrás), el mouse ni dos dedos', () => {
    const { drag, fire, content, log } = setup();

    drag(10, [[120], [300]]);
    drag(385, [[200], [60]]);
    fire('pointerdown', 300, 200, { pointerType: 'mouse' });
    fire('pointermove', 100, 200, { pointerType: 'mouse' });
    fire('pointerup', 100, 200, { pointerType: 'mouse' });
    fire('pointerdown', 300);
    fire('pointermove', 200);
    fire('pointerdown', 150, 200, { pointerId: 2, isPrimary: false });
    fire('pointermove', 60);
    fire('pointerup', 60);

    expect(content.style.transform).toBe('');
    expect(log).toEqual([]);
  });

  it('si el navegador se queda con el gesto, vuelve a su lugar', () => {
    const { fire, content, log } = setup();

    fire('pointerdown', 300);
    fire('pointermove', 150);
    fire('pointercancel', 150);

    expect(content.style.transform).toBe('');
    expect(log).toEqual([]);
  });

  it('con movimiento reducido cambia igual, sin desplazarse', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { fire, content, log } = setup();

    fire('pointerdown', 300);
    now += 40;
    fire('pointermove', 100);
    expect(content.style.transform).toBe('');
    fire('pointerup', 100);

    expect(log).toEqual(['siguiente']);
  });
});
