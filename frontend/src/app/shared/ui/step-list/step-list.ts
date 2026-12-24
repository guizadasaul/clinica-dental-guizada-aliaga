import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { TextPart } from '../../utils/rich-text.util';

export interface StepListItem {
  /** El ícono que la persona va a buscar en la pantalla; sin él, va el número del paso. */
  readonly icon?: string;
  readonly parts: readonly TextPart[];
}

/** Pasos en orden, con lo que hay que tocar destacado. */
@Component({
  selector: 'app-step-list',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './step-list.html',
  styleUrl: './step-list.scss',
})
export class StepListComponent {
  readonly steps = input.required<readonly StepListItem[]>();
}
