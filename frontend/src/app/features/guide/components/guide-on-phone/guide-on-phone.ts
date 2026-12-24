import { ChangeDetectionStrategy, Component, DOCUMENT, computed, inject, input } from '@angular/core';
import { StepListComponent } from '../../../../shared/ui/step-list/step-list';
import { richText } from '../../../../shared/utils/rich-text.util';

/**
 * En la computadora no se ofrece instalar la app ni activar los avisos: aquí
 * se explica cómo llegar a ese mismo paso desde el celular.
 */
@Component({
  selector: 'app-guide-on-phone',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StepListComponent],
  template: `<app-step-list [steps]="steps()" />`,
  styles: `
    :host {
      display: block;
      margin-top: var(--space-5);
    }
  `,
})
export class GuideOnPhoneComponent {
  /** El paso de la guía al que hay que llegar: «La app» o «Avisos». */
  readonly step = input.required<string>();

  private readonly address = `${inject(DOCUMENT).location.host}/dashboard`;

  protected readonly steps = computed(() =>
    [
      `En tu celular, abre el navegador y entra a *${this.address}*.`,
      'Ingresa con la misma cuenta que usas aquí.',
      `Toca tu foto o tus iniciales, arriba a la derecha, y elige *Guía de uso*. Después, *${this.step()}*.`,
    ].map((text) => ({ parts: richText(text) })),
  );
}
