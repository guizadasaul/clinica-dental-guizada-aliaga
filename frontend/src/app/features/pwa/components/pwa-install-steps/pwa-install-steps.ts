import { ChangeDetectionStrategy, Component, DOCUMENT, inject, signal } from '@angular/core';
import { StepListComponent } from '../../../../shared/ui/step-list/step-list';
import { PwaInstallService } from '../../services/pwa-install.service';
import { installGuide } from '../../install-guide';

/**
 * Los pasos para instalar la app desde el navegador que se está usando, con el
 * enlace para seguir en otro cuando ese no deja. Los usan la hoja de la app y
 * la guía de primeros pasos.
 */
@Component({
  selector: 'app-pwa-install-steps',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StepListComponent],
  templateUrl: './pwa-install-steps.html',
  styleUrl: './pwa-install-steps.scss',
})
export class PwaInstallStepsComponent {
  protected readonly guide = installGuide(inject(PwaInstallService));
  /** Lo que se copia para seguir en otro navegador: el panel, no esta página. */
  protected readonly appLink = `${inject(DOCUMENT).location.origin}/dashboard`;
  protected readonly copyState = signal<'idle' | 'copied' | 'error'>('idle');

  protected async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.appLink);
      this.copyState.set('copied');
    } catch {
      // Algunos navegadores de otras apps no dejan copiar: queda el enlace a
      // la vista para copiarlo a mano.
      this.copyState.set('error');
    }
  }
}
