import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PwaPushSettingsComponent } from '../../../pwa/components/pwa-push-settings/pwa-push-settings';
import { FAILURE_TEXT, ROLE_BENEFIT, worksInChrome } from '../../../pwa/pwa-texts';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';
import { PwaOfferService } from '../../../pwa/services/pwa-offer.service';
import type { GuideRole } from '../../guide.model';
import { GuideOnPhoneComponent } from '../guide-on-phone/guide-on-phone';

/**
 * Paso «Avisos»: activarlos y mandar uno de prueba. En el iPhone sin la app
 * instalada no se puede: manda al paso anterior. El permiso del sistema se
 * pide recién al tocar «Activar avisos».
 */
@Component({
  selector: 'app-guide-push-step',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, GuideOnPhoneComponent, PwaPushSettingsComponent],
  templateUrl: './guide-push-step.html',
  styleUrl: './guide-push-step.scss',
})
export class GuidePushStepComponent {
  readonly role = input.required<GuideRole>();

  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);
  protected readonly offer = inject(PwaOfferService);

  protected readonly benefit = computed(() => ROLE_BENEFIT[this.role()]);
  protected readonly failureText = computed(() => {
    const failure = this.push.failure();
    return failure ? FAILURE_TEXT[failure] : null;
  });

  protected readonly worksInChrome = worksInChrome(this.install);

  protected async enable(): Promise<void> {
    await this.push.enable();
  }
}
