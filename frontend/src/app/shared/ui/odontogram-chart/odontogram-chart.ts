import { Component, ChangeDetectionStrategy, computed, input, output } from '@angular/core';
import { PinchZoomDirective } from '../../directives/pinch-zoom.directive';
import { ODONTOGRAM_CELLS, type OdontogramCell } from '../../constants/odontogram-cells';

export interface OdontogramLegendItem {
  readonly name: string;
  readonly color: string;
  /** Título del grupo de la leyenda (ej. "Diagnósticos" / "Tratamientos") — sin grupo si se omite. */
  readonly group?: string;
}

interface OdontogramLegendGroup {
  readonly title: string | null;
  readonly items: readonly OdontogramLegendItem[];
}

/**
 * El odontograma SVG interactivo — dibujo estático + overlay de celdas
 * clickeables, compartido por el flujo de diagnóstico
 * (patient-wizard/steps/step-odontogram) y el de registro de tratamientos
 * (treatments/register-treatment-odontogram), para que sean visualmente
 * idénticos (CLI-41). Sin conocimiento de dominio: quien lo usa decide qué
 * color pintar por diente y qué dientes están "seleccionados" — este
 * componente solo dibuja y emite clics. En pantallas táctiles se acerca con dos
 * dedos o con los botones, igual en todos los lugares donde se usa.
 */
@Component({
  selector: 'app-odontogram-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PinchZoomDirective],
  templateUrl: './odontogram-chart.html',
  styleUrl: './odontogram-chart.scss',
})
export class OdontogramChartComponent {
  /** Color de fondo por diente ya marcado (diagnóstico o tratamiento) — vacío si sano/sin marcar. */
  readonly toothColor = input<ReadonlyMap<number, string>>(new Map());
  /** Dientes resaltados como "seleccionados en este momento" (edición en curso). */
  readonly selectedTeeth = input<readonly number[]>([]);
  /**
   * Dientes cuyo color en `toothColor` viene de un tratamiento ya realizado
   * (CLI-107) — se pintan a intensidad alta, más fuerte que un diagnóstico.
   */
  readonly treatedTeeth = input<readonly number[]>([]);
  readonly legendItems = input<readonly OdontogramLegendItem[]>([]);
  /**
   * Nombres de los diagnósticos de cada diente (CLI-179). Con más de uno, el
   * diente muestra "+N" y el tooltip y el aria-label los listan, porque el
   * color solo puede mostrar uno.
   */
  readonly toothNames = input<ReadonlyMap<number, readonly string[]>>(new Map());
  /** En false el odontograma es solo de consulta: sin clics, foco ni hover (CLI-108). */
  readonly interactive = input(true);
  readonly toothClick = output<number>();

  /** Ítems de la leyenda agrupados en el orden en que aparece cada grupo. */
  protected readonly legendGroups = computed<OdontogramLegendGroup[]>(() => {
    const groups: { title: string | null; items: OdontogramLegendItem[] }[] = [];
    for (const item of this.legendItems()) {
      const title = item.group ?? null;
      let group = groups.find((g) => g.title === title);
      if (!group) {
        group = { title, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  });

  protected readonly cells = ODONTOGRAM_CELLS;
  protected readonly odontogramUrl = '/assets/svg/odontogram.svg';

  protected isDiagnosed(toothNumber: number): boolean {
    return this.toothColor().has(toothNumber);
  }

  protected isTreated(toothNumber: number): boolean {
    return this.treatedTeeth().includes(toothNumber);
  }

  protected isSelected(toothNumber: number): boolean {
    return this.selectedTeeth().includes(toothNumber);
  }

  protected paintFill(toothNumber: number): string {
    const color = this.toothColor().get(toothNumber);
    if (color) { return color; }
    if (this.isSelected(toothNumber)) { return '#1a2b5e'; }
    return 'transparent';
  }

  /** Cuántos diagnósticos más tiene el diente además del que da el color (0 si tiene uno o ninguno). */
  protected extraCount(toothNumber: number): number {
    return Math.max((this.toothNames().get(toothNumber)?.length ?? 0) - 1, 0);
  }

  /** "Diente 16" o, con diagnósticos, "Diente 16: Caries, Periodontitis". */
  protected cellLabel(toothNumber: number): string {
    const names = this.toothNames().get(toothNumber) ?? [];
    return names.length > 0 ? `Diente ${toothNumber}: ${names.join(', ')}` : `Diente ${toothNumber}`;
  }

  protected onCellClick(cell: OdontogramCell): void {
    if (!this.interactive()) { return; }
    this.toothClick.emit(cell.number);
  }
}
