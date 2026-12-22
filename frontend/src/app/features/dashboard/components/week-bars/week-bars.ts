import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { WEEK_ARIA_LABEL } from '../../utils/day-summary';
import type { Week } from '../../utils/day-summary';

/** Alto (en %) de las siete barras grises que se ven mientras carga la semana. */
const SKELETON_BARS = [55, 80, 30, 60, 15, 60, 70];

/**
 * "Tus próximos 7 días" del Inicio del doctor: una lista de siete enlaces,
 * uno por día, con su cifra y su barra. Cada uno abre la agenda en ese día.
 * Solo dibuja: la semana ya viene calculada (`buildWeek`).
 */
@Component({
  selector: 'app-week-bars',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './week-bars.html',
  styleUrl: './week-bars.scss',
})
export class WeekBarsComponent {
  /** La semana lista para dibujar; null mientras carga (siete barras grises). */
  readonly week = input.required<Week | null>();

  protected readonly listLabel = WEEK_ARIA_LABEL;
  protected readonly agendaRoute = '/dashboard/agenda';
  protected readonly skeleton = SKELETON_BARS;
}
