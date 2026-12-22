import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import type {
  DayBand,
  DayBandAppointmentsCell,
  DayBandMarker,
  DayBandRow,
  DayBandScheduleRow,
  DayMarkKind,
} from '../../utils/day-band';

/** Celdas grises que se ven mientras carga la jornada. */
const SKELETON_CELLS = [0, 1, 2, 3, 4, 5, 6, 7];
/** La etiqueta de la hora mide unos 40 px: cerca de un canto se corre hacia adentro. */
const MARKER_EDGE = 0.06;
/** A menos de esta distancia (en columnas), la etiqueta de la hora tapa el rótulo de la columna. */
const MARKER_COVERS = 0.36;

/** El ícono que acompaña a cada marca, para que no dependa solo del color. */
const MARK_ICONS: Readonly<Partial<Record<DayMarkKind, string>>> = {
  attended: 'check',
  no_diagnosis: 'error',
  no_show: 'person_off',
  no_record: 'question_mark',
};

const ARROW_STEPS: Readonly<Record<string, number>> = { ArrowLeft: -1, ArrowRight: 1 };

/** A qué bloque lleva cada tecla; null si la tecla no mueve el foco en la franja. */
function targetIndex(key: string, current: number, count: number): number | null {
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return count - 1;
  }
  const step = ARROW_STEPS[key];
  if (step === undefined) {
    return null;
  }
  return Math.min(Math.max(current + step, 0), count - 1);
}

/**
 * La franja horaria del Inicio del doctor: una fila por bloque del horario,
 * con una columna cada media hora. Solo dibuja: las filas, las celdas y la
 * marca de la hora ya vienen calculadas (`buildDayBand`). Cada cita es un
 * botón que avisa cuál se eligió; lo libre y lo bloqueado es texto.
 */
@Component({
  selector: 'app-day-band',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './day-band.html',
  styleUrl: './day-band.scss',
})
export class DayBandComponent {
  /** La franja lista para dibujar; null mientras carga (una fila de celdas grises). */
  readonly band = input.required<DayBand | null>();
  /** La cita elegida: su bloque queda presionado. */
  readonly selectedId = input<string | null>(null);

  /** El doctor eligió una cita (su id). */
  readonly picked = output<string>();
  /** Ancho de la franja en px, cada vez que cambia: de ahí sale cuántas medias horas caben por fila. */
  readonly measured = output<number>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private lastWidth = 0;

  protected readonly skeleton = SKELETON_CELLS;

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') {
        return;
      }
      const observer = new ResizeObserver((entries) =>
        this.report(entries.at(-1)?.contentRect.width),
      );
      observer.observe(this.host.nativeElement);
      destroyRef.onDestroy(() => observer.disconnect());
    });
  }

  private report(width = 0): void {
    const rounded = Math.round(width);
    if (rounded <= 0 || rounded === this.lastWidth) {
      return;
    }
    this.lastWidth = rounded;
    this.measured.emit(rounded);
  }

  /** La marca de la hora, si cae en esta fila. */
  protected markerOf(band: DayBand, row: DayBandRow): DayBandMarker | null {
    return band.marker?.rowKey === row.key ? band.marker : null;
  }

  protected atStart(marker: DayBandMarker): boolean {
    return marker.gridFraction < MARKER_EDGE;
  }

  protected atEnd(marker: DayBandMarker): boolean {
    return marker.gridFraction > 1 - MARKER_EDGE;
  }

  /** El rótulo de esta columna queda debajo de la etiqueta de la hora: se esconde. */
  protected hourCovered(band: DayBand, row: DayBandScheduleRow, index: number): boolean {
    const marker = this.markerOf(band, row);
    return marker !== null && Math.abs(marker.fraction * row.columns - index) < MARKER_COVERS;
  }

  /** Cuántos bloques apila la celda (el enlace "+N más" cuenta como uno). */
  protected depth(cell: DayBandAppointmentsCell): number {
    return cell.appointments.length + (cell.moreCount > 0 ? 1 : 0);
  }

  protected iconOf(kind: DayMarkKind): string | null {
    return MARK_ICONS[kind] ?? null;
  }

  /** Flechas izquierda y derecha pasan de un bloque a otro; Inicio y Fin, al primero y al último. */
  protected onKeydown(event: KeyboardEvent, id: string): void {
    const ids = this.band()?.appointmentIds ?? [];
    const target = targetIndex(event.key, ids.indexOf(id), ids.length);
    if (target === null) {
      return;
    }
    event.preventDefault();
    this.focusBlock(ids[target]);
  }

  private focusBlock(id: string): void {
    const blocks = this.host.nativeElement.querySelectorAll<HTMLElement>('[data-appointment]');
    for (const block of blocks) {
      if (block.dataset['appointment'] === id) {
        block.focus();
        return;
      }
    }
  }
}
