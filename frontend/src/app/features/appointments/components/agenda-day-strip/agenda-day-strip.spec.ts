import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { addDays, clinicToday, mondayOf } from '../../../../shared/utils/clinic-date.util';
import { AgendaDayStripComponent, type VisibleDays } from './agenda-day-strip';

/** Medidas de un celular: cada día ocupa 50 px y entran siete y medio. */
const STEP = 50;
const WIDTH = 375;
/** Lo que ocupa un día ahora: cambia al girar el teléfono. */
let step = STEP;
const WEEKS_BACK = 8;

const today = clinicToday();
const thisWeek = mondayOf(today);

function mockLayout(): void {
  const index = (el: HTMLElement) =>
    [...el.parentElement!.querySelectorAll('[data-date]')].indexOf(el);
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
    return this.dataset['date'] ? 4 + index(this) * step : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(STEP - 4);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockImplementation(() => (step * WIDTH) / STEP);
  vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockImplementation(() => step * 7 * 34);
}

async function setup(selected = today, busy: string[] = []) {
  const fixture = TestBed.createComponent(AgendaDayStripComponent);
  const strip = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('.strip')!;
  const scrollTo = vi.fn((options: ScrollToOptions) => {
    strip.scrollLeft = options.left!;
    strip.dispatchEvent(new Event('scroll'));
  });
  strip.scrollTo = scrollTo as unknown as typeof strip.scrollTo;
  const picked: string[] = [];
  const visible: VisibleDays[] = [];
  fixture.componentInstance.daySelected.subscribe((date) => picked.push(date));
  fixture.componentInstance.visibleChange.subscribe((days) => visible.push(days));
  fixture.componentRef.setInput('selected', selected);
  fixture.componentRef.setInput('busyDates', new Set(busy));
  await fixture.whenStable();
  return { fixture, strip, scrollTo, picked, visible };
}

function day(fixture: ComponentFixture<AgendaDayStripComponent>, date: string): HTMLElement {
  return (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(`[data-date="${date}"]`)!;
}

function select(fixture: ComponentFixture<AgendaDayStripComponent>, date: string) {
  fixture.componentRef.setInput('selected', date);
  return fixture.whenStable();
}

describe('AgendaDayStripComponent', () => {
  /** Avisa que la tira cambió de tamaño. */
  let resize: () => void;

  beforeEach(() => {
    step = STEP;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) { resize = callback; }
        observe = vi.fn();
        disconnect = vi.fn();
      },
    );
    mockLayout();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('abre con la semana del día elegido desde el lunes, y avisa qué días se ven', async () => {
    const { fixture, strip, scrollTo, visible } = await setup();

    expect(scrollTo).toHaveBeenCalledWith({ left: WEEKS_BACK * 7 * STEP, behavior: 'instant' });
    expect(strip.scrollLeft).toBe(WEEKS_BACK * 7 * STEP);
    expect(visible).toEqual([{ first: thisWeek, last: addDays(thisWeek, 6) }]);
    expect(day(fixture, today).getAttribute('aria-selected')).toBe('true');
    expect(day(fixture, today).classList).toContain('strip__day--today');
  });

  it('llega de corrido a los meses que siguen, con el nombre de cada mes', async () => {
    const { fixture } = await setup();
    const root = fixture.nativeElement as HTMLElement;

    expect(day(fixture, addDays(today, 150))).not.toBeNull();
    const months = [...root.querySelectorAll<HTMLElement>('.strip__month')];
    expect(months.length).toBeGreaterThanOrEqual(8);
    // Cada mes ocupa las columnas de sus días, sin huecos entre uno y otro.
    const columns = months.map((m) => m.style.gridColumn.split('/').map(Number));
    expect(columns[0][0]).toBe(1);
    columns.slice(1).forEach(([from], i) => expect(from).toBe(columns[i][1]));
    expect(columns.at(-1)![1]).toBe(root.querySelectorAll('[data-date]').length + 1);
  });

  it('el mes lleva el año cuando no es el de ahora', async () => {
    const { fixture } = await setup();
    const nextYear = String(Number(today.slice(0, 4)) + 1);
    const labels = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.strip__month-name')].map(
      (m) => m.textContent!.trim(),
    );

    expect(labels.some((label) => label.endsWith(today.slice(0, 4)))).toBe(false);
    // 26 semanas hacia adelante llegan al año siguiente solo en la segunda mitad del año.
    const reaches = addDays(thisWeek, 26 * 7 - 1).startsWith(nextYear);
    expect(labels.some((label) => label.endsWith(nextYear))).toBe(reaches);
  });

  it('tocar un día lo elige sin mover la tira, y los días con citas llevan su punto', async () => {
    const busy = addDays(thisWeek, 2);
    const { fixture, scrollTo, picked } = await setup(today, [busy]);
    scrollTo.mockClear();

    day(fixture, busy).click();
    expect(picked).toEqual([busy]);
    await select(fixture, busy);

    expect(scrollTo).not.toHaveBeenCalled();
    expect(day(fixture, busy).getAttribute('aria-label')).toMatch(/, con citas$/);
    expect(day(fixture, addDays(busy, 1)).getAttribute('aria-label')).not.toMatch(/con citas/);
    expect(day(fixture, busy).querySelector('.strip__dot--on')).not.toBeNull();
  });

  it('desplazarla no cambia el día: al quedarse quieta avisa una vez qué días se ven', async () => {
    const { strip, picked, visible } = await setup();
    vi.useFakeTimers();
    visible.length = 0;

    for (const weeks of [1, 2, 3]) {
      strip.scrollLeft = (WEEKS_BACK + weeks) * 7 * STEP;
      strip.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(40);
    }
    expect(visible).toEqual([]);
    vi.advanceTimersByTime(200);

    expect(visible).toEqual([{ first: addDays(thisWeek, 21), last: addDays(thisWeek, 27) }]);
    expect(picked).toEqual([]);
    // Si vuelve a quedar en los mismos días, no repite el aviso.
    strip.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(200);
    expect(visible).toHaveLength(1);
  });

  it('si el día elegido quedó fuera de la vista, lo trae: cerca con recorrido, de lejos directo', async () => {
    const { fixture, scrollTo } = await setup(thisWeek);
    scrollTo.mockClear();

    await select(fixture, addDays(thisWeek, 8));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: (WEEKS_BACK + 1) * 7 * STEP, behavior: 'smooth' });

    await select(fixture, addDays(thisWeek, 70));
    expect(scrollTo).toHaveBeenLastCalledWith({ left: (WEEKS_BACK + 10) * 7 * STEP, behavior: 'instant' });
  });

  it('con movimiento reducido va directo', async () => {
    const { fixture, scrollTo } = await setup(thisWeek);
    vi.stubGlobal('matchMedia', () => ({ matches: true }));

    await select(fixture, addDays(thisWeek, 8));

    expect(scrollTo.mock.lastCall![0].behavior).toBe('instant');
  });

  it('cerca del final se arma alrededor del día elegido, sin que salte lo que se veía', async () => {
    const { fixture, strip, scrollTo } = await setup();
    strip.scrollLeft = (WEEKS_BACK + 24) * 7 * STEP;
    scrollTo.mockClear();
    const far = addDays(thisWeek, 24 * 7 + 2);

    await select(fixture, far);

    expect(day(fixture, addDays(far, 100))).not.toBeNull();
    expect(strip.scrollLeft).toBe(WEEKS_BACK * 7 * STEP);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('un enlace a una fecha muy lejana arma la misma cantidad de días', async () => {
    const { fixture } = await setup('2090-03-15');

    expect(day(fixture, '2090-03-15').getAttribute('aria-selected')).toBe('true');
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('[data-date]')).toHaveLength(34 * 7);
  });

  it('con el teclado: un solo día recibe el foco y las flechas pasan al de al lado', async () => {
    const { fixture, strip, picked } = await setup();
    document.body.append(fixture.nativeElement as HTMLElement);
    expect(strip.querySelectorAll('[tabindex="0"]')).toHaveLength(1);

    const press = (key: string) =>
      day(fixture, today).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    press('ArrowLeft');
    press('Enter');
    press('ArrowRight');
    expect(picked).toEqual([addDays(today, -1), addDays(today, 1)]);

    await select(fixture, addDays(today, 1));
    expect(document.activeElement).toBe(day(fixture, addDays(today, 1)));
  });

  it('si los estilos llegan después, no avisa nada hasta entonces y ahí queda en su semana', async () => {
    step = 0;
    const { strip, visible } = await setup();
    expect(visible).toEqual([]);

    step = STEP;
    resize();

    expect(strip.scrollLeft).toBe(WEEKS_BACK * 7 * STEP);
    expect(visible).toEqual([{ first: thisWeek, last: addDays(thisWeek, 6) }]);
  });

  it('al girar el teléfono se siguen viendo los días donde la persona la dejó', async () => {
    const { strip } = await setup();
    vi.useFakeTimers();
    strip.dispatchEvent(new Event('pointerdown'));
    strip.scrollLeft = (WEEKS_BACK * 7 + 10) * STEP;
    strip.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(200);

    resize(); // Mismo ancho: no la toca.
    expect(strip.scrollLeft).toBe((WEEKS_BACK * 7 + 10) * STEP);
    step = 100;
    resize();

    expect(strip.scrollLeft).toBe((WEEKS_BACK * 7 + 10) * 100);
  });
});
