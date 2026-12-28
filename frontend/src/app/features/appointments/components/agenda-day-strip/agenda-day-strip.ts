import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  Injector,
  afterNextRender,
  computed,
  effect,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import {
  CLINIC_TIME_ZONE,
  addDays,
  clinicToday,
  daysBetween,
  mondayOf,
} from '../../../../shared/utils/clinic-date.util';

/** Semanas que se recorren hacia atrás y hacia adelante. */
const WEEKS_BACK = 8;
const WEEKS_AHEAD = 26;
/** Con el día elegido más cerca del borde que esto, la tira se arma alrededor de él. */
const EDGE_WEEKS = 4;
/** Sin eventos de scroll por este rato, la tira se quedó quieta. */
const SETTLE_MS = 120;

const WEEKDAY = new Intl.DateTimeFormat('es-BO', { timeZone: CLINIC_TIME_ZONE, weekday: 'short' });
const MONTH = new Intl.DateTimeFormat('es-BO', { timeZone: CLINIC_TIME_ZONE, month: 'long' });

interface StripDay {
  readonly date: string;
  readonly weekday: string;
  readonly dayNum: number;
  /** "Lun 28 de diciembre": lo que lee un lector de pantalla. */
  readonly label: string;
}

interface StripMonth {
  /** "2027-01" */
  readonly key: string;
  readonly label: string;
  /** Las columnas que ocupan sus días. */
  readonly column: string;
}

/** Los días que se ven enteros en la tira. */
export interface VisibleDays {
  readonly first: string;
  readonly last: string;
}

function noon(date: string): Date {
  return new Date(`${date}T12:00:00-04:00`);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1).replace(/\.$/, '');
}

/**
 * Los días de la agenda en el celular: una tira que se desplaza con el dedo y
 * muestra el día que se toca. Desplazarla no cambia el día elegido.
 */
@Component({
  selector: 'app-agenda-day-strip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './agenda-day-strip.html',
  styleUrl: './agenda-day-strip.scss',
})
export class AgendaDayStripComponent {
  /** El día a la vista en la agenda (YYYY-MM-DD). */
  readonly selected = input.required<string>();
  /** Días con citas: llevan un punto. */
  readonly busyDates = input<ReadonlySet<string>>(new Set<string>());

  readonly daySelected = output<string>();
  /** Al abrir y cada vez que la tira se queda quieta en otros días. */
  readonly visibleChange = output<VisibleDays>();

  private readonly injector = inject(Injector);
  private readonly stripRef = viewChild.required<ElementRef<HTMLElement>>('strip');

  /** Se vuelve a mirar al cambiar de día: la app puede quedar abierta de un día para otro. */
  protected readonly today = computed(() => {
    this.selected();
    return clinicToday();
  });

  private readonly start = computed(() => {
    const thisWeek = mondayOf(this.today());
    const week = mondayOf(this.selected());
    const near =
      week >= addDays(thisWeek, -7 * (WEEKS_BACK - EDGE_WEEKS)) &&
      week <= addDays(thisWeek, 7 * (WEEKS_AHEAD - EDGE_WEEKS));
    return addDays(near ? thisWeek : week, -7 * WEEKS_BACK);
  });

  protected readonly days = computed<StripDay[]>(() => {
    const start = this.start();
    return Array.from({ length: 7 * (WEEKS_BACK + WEEKS_AHEAD) }, (_, i) => {
      const date = addDays(start, i);
      const weekday = capitalize(WEEKDAY.format(noon(date)));
      const dayNum = Number(date.slice(8));
      return { date, weekday, dayNum, label: `${weekday} ${dayNum} de ${MONTH.format(noon(date))}` };
    });
  });

  protected readonly months = computed<StripMonth[]>(() => {
    const days = this.days();
    const thisYear = this.today().slice(0, 4);
    const starts = days.flatMap((day, i) => (i === 0 || day.dayNum === 1 ? [i] : []));
    return starts.map((from, i) => {
      const { date } = days[from];
      const year = date.slice(0, 4);
      const name = capitalize(MONTH.format(noon(date)));
      return {
        key: date.slice(0, 7),
        label: year === thisYear ? name : `${name} ${year}`,
        column: `${from + 1} / ${(starts[i + 1] ?? days.length) + 1}`,
      };
    });
  });

  /** El primer día de la tira la última vez que se dibujó. */
  private drawnStart: string | null = null;
  private lastVisible: VisibleDays | null = null;
  /** Lo que ocupaba un día la última vez que se acomodó la tira. */
  private placedStep = 0;
  /** La persona ya la movió: al cambiar de ancho se respeta dónde la dejó. */
  private moved = false;
  private focusSelected = false;
  private settleTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const date = this.selected();
      const start = this.start();
      afterNextRender(() => this.follow(date, start), { injector: this.injector });
    });
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => clearTimeout(this.settleTimer));
    // Sin pasar por la plantilla: cada evento de scroll volvería a revisar todos los días.
    afterNextRender(() => {
      const strip = this.stripRef().nativeElement;
      const passive = { passive: true };
      const onScroll = () => {
        clearTimeout(this.settleTimer);
        this.settleTimer = setTimeout(() => this.reportVisible(), SETTLE_MS);
      };
      const onMove = () => {
        this.moved = true;
      };
      strip.addEventListener('scroll', onScroll, passive);
      strip.addEventListener('pointerdown', onMove, passive);
      strip.addEventListener('wheel', onMove, passive);
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(() => this.realign());
        observer.observe(strip);
        destroyRef.onDestroy(() => observer.disconnect());
      }
    });
  }

  /** Trae ese día a la vista, con su semana desde el lunes. Si ya se ve, no mueve nada. */
  reveal(date: string, animate = true): void {
    const strip = this.stripRef().nativeElement;
    const day = this.dayElement(date);
    const monday = this.dayElement(mondayOf(date));
    if (!day || !monday) {
      return;
    }
    const pad = this.dayElement(this.start())?.offsetLeft ?? 0;
    const left = day.offsetLeft - pad;
    const hidden =
      left < strip.scrollLeft - 1 ||
      day.offsetLeft + day.offsetWidth > strip.scrollLeft + strip.clientWidth + 1;
    if (!hidden) {
      return;
    }
    const target = monday.offsetLeft - pad;
    // De lejos, el recorrido completo solo haría esperar.
    const near = Math.abs(target - strip.scrollLeft) <= 2 * strip.clientWidth;
    strip.scrollTo({
      left: target,
      behavior: animate && near && !reducedMotion() ? 'smooth' : 'instant',
    });
  }

  /** Con el teclado se entra a la tira una sola vez, y las flechas pasan de día. */
  protected onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
      return;
    }
    event.preventDefault();
    this.focusSelected = true;
    this.daySelected.emit(addDays(this.selected(), event.key === 'ArrowLeft' ? -1 : 1));
  }

  /** Cambió el día elegido: la tira lo acompaña si quedó fuera de la vista. */
  private follow(date: string, start: string): void {
    const strip = this.stripRef().nativeElement;
    const first = this.drawnStart === null;
    if (this.drawnStart !== null && this.drawnStart !== start) {
      // La tira se armó desde otra semana: se corre lo mismo, para que lo que se veía no salte.
      strip.scrollLeft += daysBetween(start, this.drawnStart) * this.dayStep();
    }
    this.drawnStart = start;
    this.reveal(date, !first);
    if (first) {
      this.placedStep = this.dayStep();
      this.reportVisible();
    }
    if (this.focusSelected) {
      this.focusSelected = false;
      this.dayElement(date)?.focus({ preventScroll: true });
    }
  }

  /**
   * Los días cambiaron de ancho: se giró el teléfono, o los estilos generales
   * llegaron después que la agenda (con conexión lenta) y no estaba acomodada.
   */
  private realign(): void {
    const step = this.dayStep();
    if (step === this.placedStep) {
      return;
    }
    this.placedStep = step;
    const first = (this.moved && this.lastVisible?.first) || mondayOf(this.selected());
    this.stripRef().nativeElement.scrollLeft = daysBetween(this.start(), first) * step;
    this.reportVisible();
  }

  private reportVisible(): void {
    const step = this.dayStep();
    const strip = this.stripRef().nativeElement;
    if (!step || strip.scrollWidth <= strip.clientWidth) {
      return; // Todavía sin estilos.
    }
    const days = this.days();
    const from = Math.min(Math.max(Math.round(strip.scrollLeft / step), 0), days.length - 1);
    const to = Math.min(from + Math.max(Math.floor(strip.clientWidth / step), 1) - 1, days.length - 1);
    const visible = { first: days[from].date, last: days[to].date };
    if (visible.first !== this.lastVisible?.first || visible.last !== this.lastVisible.last) {
      this.lastVisible = visible;
      this.visibleChange.emit(visible);
    }
  }

  /** Píxeles de un día al siguiente. */
  private dayStep(): number {
    const [first, second] = this.stripRef().nativeElement.querySelectorAll<HTMLElement>('[data-date]');
    return second.offsetLeft - first.offsetLeft;
  }

  private dayElement(date: string): HTMLElement | null {
    return this.stripRef().nativeElement.querySelector<HTMLElement>(`[data-date="${date}"]`);
  }
}

function reducedMotion(): boolean {
  return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}
