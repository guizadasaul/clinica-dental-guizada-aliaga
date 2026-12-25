import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PwaInstallStepsComponent } from '../../../pwa/components/pwa-install-steps/pwa-install-steps';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';
import { PwaOfferService } from '../../../pwa/services/pwa-offer.service';
import { GuideOnPhoneComponent } from '../guide-on-phone/guide-on-phone';

/**
 * Paso «La app»: el botón «Instalar» si el navegador lo permite o, si no, los
 * pasos de ese navegador. En la computadora, cómo hacerlo desde el celular.
 */
@Component({
  selector: 'app-guide-app-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [GuideOnPhoneComponent, PwaInstallStepsComponent],
  templateUrl: './guide-app-step.html',
  styleUrl: './guide-app-step.scss',
})
export class GuideAppStepComponent {
  protected readonly install = inject(PwaInstallService);
  protected readonly offer = inject(PwaOfferService);

  protected async promptInstall(): Promise<void> {
    await this.install.promptInstall();
  }
}
