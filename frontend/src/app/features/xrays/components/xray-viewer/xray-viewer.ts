import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ToothNumbersInputComponent } from '../../../../shared/ui/tooth-numbers-input/tooth-numbers-input';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import { clinicToday } from '../../../../shared/utils/clinic-date.util';
import { field } from '../../../../shared/validation/field';
import { normalizeText, optionalTextError } from '../../../../shared/validation/text.validator';
import type { Xray } from '../../models/xray.model';
import { XraysService } from '../../services/xrays.service';
import { takenDateError } from '../../utils/taken-date.util';
import { takenDateLabel, teethLabel, xrayLabel } from '../../utils/xray-labels.util';
import {
  FIT,
  MAX_SCALE,
  panBy,
  zoomAt,
  type Point,
  type StageSize,
  type ZoomView,
} from '../../utils/zoom.util';

const NOTES_MAX = 500;
/** Cuánto acerca cada toque en + o −. */
const ZOOM_STEP = 1.5;

type ImageState = 'loading' | 'ready' | 'error';

/**
 * Una radiografía a pantalla completa: acercarla, pasar a la anterior o la
 * siguiente, descargarla, corregir sus datos o eliminarla. Es un <dialog>
 * modal del navegador: el teclado queda adentro y Escape lo cierra.
 */
@Component({
  selector: 'app-xray-viewer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ToothNumbersInputComponent],
  templateUrl: './xray-viewer.html',
  styleUrl: './xray-viewer.scss',
  host: {
    // En el documento: al llegar a la última, el botón con el foco se deshabilita.
    '(document:keydown.arrowleft)': 'show(previous())',
    '(document:keydown.arrowright)': 'show(next())',
  },
})
export class XrayViewerComponent {
  private readonly xraysService = inject(XraysService);

  readonly patientId = input.required<string>();
  /** Por las que se pasa con Anterior y Siguiente. */
  readonly xrays = input.required<Xray[]>();
  readonly xray = input.required<Xray>();

  readonly closed = output<void>();
  readonly navigated = output<Xray>();
  readonly updated = output<Xray>();
  readonly deleted = output<Xray>();
  /** La imagen no abrió: puede que el enlace haya vencido. */
  readonly reloadRequested = output<void>();

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly stage = viewChild<ElementRef<HTMLElement>>('stage');

  protected readonly today = clinicToday();
  protected readonly notesMax = NOTES_MAX;
  protected readonly maxScale = MAX_SCALE;

  // Fuente de los estados de abajo: se reinician al pasar a otra radiografía,
  // no cuando la misma llega de nuevo con sus datos corregidos.
  private readonly xrayId = computed(() => this.xray().id);
  protected readonly fileUrl = computed(() => this.xray().fileUrl);

  private readonly index = computed(() => this.xrays().findIndex((x) => x.id === this.xray().id));
  protected readonly previous = computed(() => this.xrays()[this.index() - 1] ?? null);
  protected readonly next = computed(() => this.xrays()[this.index() + 1] ?? null);
  protected readonly position = computed(() => `${this.index() + 1} de ${this.xrays().length}`);
  protected readonly isPdf = computed(() => this.xray().contentType === 'application/pdf');
  protected readonly label = computed(() => xrayLabel(this.xray()));
  protected readonly teeth = computed(() => teethLabel(this.xray().toothNumbers));
  protected readonly takenOn = computed(() => takenDateLabel(this.xray()));

  /** Cada radiografía arranca entera y cargando. */
  protected readonly imageState = linkedSignal<string, ImageState>({
    source: this.fileUrl,
    computation: () => 'loading',
  });
  protected readonly view = linkedSignal<string, ZoomView>({
    source: this.xrayId,
    computation: () => FIT,
  });
  protected readonly transform = computed(() => {
    const { x, y, scale } = this.view();
    return `translate(${x}px, ${y}px) scale(${scale})`;
  });
  protected readonly zoomPercent = computed(() => Math.round(this.view().scale * 100));
  /** Solo los botones animan el acercamiento; el dedo y la rueda van uno a uno. */
  protected readonly smooth = signal(false);

  protected readonly editing = linkedSignal<string, boolean>({
    source: this.xrayId,
    computation: () => false,
  });
  protected readonly takenDate = field<string>('', takenDateError);
  protected readonly notes = field<string>('', (v) => optionalTextError(v, NOTES_MAX));
  protected readonly draftTeeth = signal<number[]>([]);
  protected readonly teethProblem = signal<string | null>(null);

  /** Una acción por vez: 'save', 'delete' o 'download'. */
  protected readonly busy = signal<'save' | 'delete' | 'download' | null>(null);
  protected readonly error = linkedSignal<string, string | null>({
    source: this.xrayId,
    computation: () => null,
  });

  /** Los dedos (o el mouse) apoyados sobre la imagen. */
  private readonly pointers = new Map<number, Point>();

  constructor() {
    const scrollLock = inject(ScrollLockService);
    scrollLock.lock();
    inject(DestroyRef).onDestroy(() => scrollLock.unlock());
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  /** Escape: primero sale de la edición, después cierra. */
  protected onCancel(event: Event): void {
    event.preventDefault();
    if (this.editing()) {
      this.editing.set(false);
    } else {
      this.closed.emit();
    }
  }

  protected show(xray: Xray | null): void {
    // Editando, las flechas mueven el cursor del campo.
    if (xray && !this.editing()) {
      this.navigated.emit(xray);
    }
  }

  // ─── Acercar y mover ──────────────────────────────────────────────────────

  protected zoomIn(): void {
    this.zoomFromButton(ZOOM_STEP);
  }

  protected zoomOut(): void {
    this.zoomFromButton(1 / ZOOM_STEP);
  }

  protected fit(): void {
    this.smooth.set(true);
    this.view.set(FIT);
  }

  protected onWheel(event: WheelEvent): void {
    event.preventDefault();
    this.smooth.set(false);
    this.zoom(Math.exp(-event.deltaY / 300), event);
  }

  protected onPointerDown(event: PointerEvent): void {
    this.smooth.set(false);
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.stage()?.nativeElement.setPointerCapture?.(event.pointerId);
  }

  /** Un dedo mueve; dos, acercan hacia el punto medio y también mueven. */
  protected onPointerMove(event: PointerEvent): void {
    const before = this.pointers.get(event.pointerId);
    if (!before) {
      return;
    }
    const now = { x: event.clientX, y: event.clientY };
    const other = [...this.pointers.entries()].find(([id]) => id !== event.pointerId)?.[1];
    this.pointers.set(event.pointerId, now);
    if (!other) {
      this.view.update((v) => panBy(v, now.x - before.x, now.y - before.y, this.stageSize()));
      return;
    }
    const middle = { clientX: (now.x + other.x) / 2, clientY: (now.y + other.y) / 2 };
    this.zoom(distance(now, other) / Math.max(1, distance(before, other)), middle);
    this.view.update((v) =>
      panBy(v, (now.x - before.x) / 2, (now.y - before.y) / 2, this.stageSize()),
    );
  }

  protected onPointerEnd(event: PointerEvent): void {
    this.pointers.delete(event.pointerId);
  }

  private zoomFromButton(factor: number): void {
    this.smooth.set(true);
    this.view.update((v) => zoomAt(v, factor, { x: 0, y: 0 }, this.stageSize()));
  }

  private zoom(factor: number, at: { clientX: number; clientY: number }): void {
    const box = this.stage()?.nativeElement.getBoundingClientRect();
    if (box) {
      const point = {
        x: at.clientX - box.left - box.width / 2,
        y: at.clientY - box.top - box.height / 2,
      };
      this.view.update((v) => zoomAt(v, factor, point, box));
    }
  }

  private stageSize(): StageSize {
    return this.stage()?.nativeElement.getBoundingClientRect() ?? { width: 0, height: 0 };
  }

  // ─── Descargar, corregir y eliminar ───────────────────────────────────────

  protected async download(): Promise<void> {
    const xray = this.xray();
    await this.run('download', 'No se pudo descargar. Vuelve a intentarlo.', async () => {
      const url = URL.createObjectURL(await firstValueFrom(this.xraysService.download(xray)));
      const link = document.createElement('a');
      link.href = url;
      link.download = xray.fileName;
      link.click();
      // Safari todavía la está leyendo cuando vuelve click().
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    });
  }

  protected edit(): void {
    const xray = this.xray();
    this.takenDate.reset(xray.takenDate.slice(0, 10));
    this.notes.reset(xray.notes ?? '');
    this.draftTeeth.set(xray.toothNumbers);
    this.teethProblem.set(null);
    this.error.set(null);
    this.editing.set(true);
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    this.takenDate.markTouched();
    this.notes.markTouched();
    if (this.takenDate.error() || this.notes.error() || this.teethProblem()) {
      return;
    }
    await this.run('save', 'No se pudieron guardar los cambios. Vuelve a intentarlo.', async () => {
      const updated = await firstValueFrom(
        this.xraysService.update(this.patientId(), this.xray().id, {
          takenDate: this.takenDate.value(),
          toothNumbers: this.draftTeeth(),
          notes: normalizeText(this.notes.value()) || undefined,
        }),
      );
      this.editing.set(false);
      this.updated.emit(updated);
    });
  }

  /** Sin confirmar: se puede deshacer desde el aviso. */
  protected async delete(): Promise<void> {
    const xray = this.xray();
    await this.run('delete', 'No se pudo eliminar. Vuelve a intentarlo.', async () => {
      await firstValueFrom(this.xraysService.delete(this.patientId(), xray.id));
      this.deleted.emit(xray);
    });
  }

  protected inputValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  private async run(
    action: 'save' | 'delete' | 'download',
    failure: string,
    work: () => Promise<void>,
  ): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(action);
    this.error.set(null);
    try {
      await work();
    } catch {
      this.error.set(failure);
    } finally {
      this.busy.set(null);
    }
  }
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
