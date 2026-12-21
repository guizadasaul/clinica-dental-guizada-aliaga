import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import type { UserRole } from '../../../../auth/models/authenticated-user.model';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaSheetComponent } from '../pwa-sheet/pwa-sheet';

/** «Ahora no» en este dispositivo: la tarjeta no vuelve (el menú sigue ofreciéndolo). */
export const PWA_CARD_DISMISSED_KEY = 'cga-pwa-card-dismissed';

type CardVariant = 'install' | 'enable' | 'enabled' | 'blocked';

/** Para qué le sirven los avisos a cada rol, en una línea. */
const ROLE_BENEFIT: Record<UserRole, string> = {
  odontologist: 'Entérate al momento de cada reserva y de cada pago con QR.',
  patient: 'Te recordamos tus citas y te avisamos de cualquier cambio.',
  admin: 'Te avisamos cuando haya un comentario por aprobar o un doctor active su cuenta.',
};

/**
 * Tarjeta de Inicio que ofrece el paso que falta: instalar la app (iPhone) o
 * activar los avisos. Nunca se abre sola encima de nada: está en la página y
 * se cierra con «Ahora no». El permiso del sistema se pide recién al tocar
 * «Activar avisos».
 */
@Component({
  selector: 'app-pwa-setup-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PwaSheetComponent],
  templateUrl: './pwa-setup-card.html',
  styleUrl: './pwa-setup-card.scss',
})
export class PwaSetupCardComponent {
  readonly role = input.required<UserRole>();

  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);

  private readonly dismissed = signal(localStorage.getItem(PWA_CARD_DISMISSED_KEY) === '1');
  /** Lo que pasó al tocar «Activar avisos» en esta tarjeta. */
  private readonly outcome = signal<'enabled' | 'blocked' | null>(null);
  protected readonly installSheetOpen = signal(false);

  protected readonly benefit = computed(() => ROLE_BENEFIT[this.role()]);

  protected readonly variant = computed<CardVariant | null>(() => {
    const outcome = this.outcome();
    if (outcome) {
      return outcome;
    }
    if (this.dismissed()) {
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
