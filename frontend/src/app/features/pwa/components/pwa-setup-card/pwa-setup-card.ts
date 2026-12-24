import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { UserRole } from '../../../../auth/models/authenticated-user.model';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaOfferService } from '../../services/pwa-offer.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';
import { FAILURE_TEXT, ROLE_BENEFIT, ROLE_SETTINGS_PLACE } from '../../pwa-texts';

/**
 * «Ahora no» en este dispositivo: la tarjeta no vuelve. Instalar y activar los
 * avisos siguen a mano en «Mi perfil» (doctor y administrador) o «Mis datos»
 * (paciente).
 */
export const PWA_CARD_DISMISSED_KEY = 'cga-pwa-card-dismissed';

type CardVariant = 'install' | 'enable' | 'enabled' | 'blocked';

/**
 * Tarjeta de Inicio que ofrece el paso que falta: instalar la app (iPhone, en
 * cualquier navegador) o activar los avisos. Nunca se abre sola encima de nada: está en la página y
 * se cierra con «Ahora no». En el navegador de la computadora no aparece
 * (`PwaOfferService`). El permiso del sistema se pide recién al tocar
 * «Activar avisos».
 */
@Component({
  selector: 'app-pwa-setup-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pwa-setup-card.html',
  styleUrl: './pwa-setup-card.scss',
})
export class PwaSetupCardComponent {
  readonly role = input.required<UserRole>();

  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);
  protected readonly sheet = inject(PwaSheetService);
  private readonly offer = inject(PwaOfferService);

  private readonly dismissed = signal(localStorage.getItem(PWA_CARD_DISMISSED_KEY) === '1');
  /** Lo que pasó al tocar «Activar avisos» en esta tarjeta. */
  private readonly outcome = signal<'enabled' | 'blocked' | null>(null);

  protected readonly benefit = computed(() => ROLE_BENEFIT[this.role()]);
  /** Dónde volver a activarlos si quedaron bloqueados: cada rol tiene su lugar. */
  protected readonly settingsPlace = computed(() => ROLE_SETTINGS_PLACE[this.role()]);

  /** Por qué no se activaron; null si no se intentó o salió bien. */
  protected readonly failureText = computed(() => {
    const failure = this.push.failure();
    return failure ? FAILURE_TEXT[failure] : null;
  });

  protected readonly variant = computed<CardVariant | null>(() => {
    const outcome = this.outcome();
    if (outcome) {
      return outcome;
    }
    if (this.dismissed() || !this.offer.offered()) {
      return null;
    }
    switch (this.push.status()) {
      case 'needs-install':
        return 'install';
      case 'off':
        return 'enable';
      default:
        return null;
    }
  });

  protected async enable(): Promise<void> {
    const status = await this.push.enable();
    if (status === 'on') {
      this.outcome.set('enabled');
    } else if (status === 'blocked') {
      this.outcome.set('blocked');
    }
  }

  protected async installApp(): Promise<void> {
    await this.install.promptInstall();
  }

  protected notNow(): void {
    localStorage.setItem(PWA_CARD_DISMISSED_KEY, '1');
    this.dismissed.set(true);
  }

  protected closeOutcome(): void {
    this.outcome.set(null);
    this.notNow();
  }
}
