import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { StepListComponent } from '../../../../shared/ui/step-list/step-list';
import type { GuideRole } from '../../guide.model';
import { GUIDE_TOPICS } from '../../guide-topics';

/**
 * Paso «Tu panel»: cada sección con sus tareas. Se abre solo la que interesa,
 * con los nombres exactos de los botones y el enlace para ir a hacerla.
 */
@Component({
  selector: 'app-guide-panel-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, StepListComponent],
  templateUrl: './guide-panel-step.html',
  styleUrl: './guide-panel-step.scss',
})
export class GuidePanelStepComponent {
  readonly role = input.required<GuideRole>();
  protected readonly topics = computed(() => GUIDE_TOPICS[this.role()]);
}
