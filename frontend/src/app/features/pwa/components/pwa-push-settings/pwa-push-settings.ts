import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { FAILURE_TEXT } from '../../pwa-texts';

/**
 * Los avisos de este dispositivo: el interruptor, cómo desbloquearlos y el
 * aviso de prueba. Los usan la hoja de la app y la guía de primeros pasos.
 */
@Component({
  selector: 'app-pwa-push-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pwa-push-settings.html',
  styleUrl: './pwa-push-settings.scss',
})
export class PwaPushSettingsComponent {
  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);

  protected readonly isOn = computed(() => this.push.status() === 'on');
  protected readonly testState = signal<'idle' | 'sending' | 'sent' | 'none' | 'error'>('idle');

  /** Por qué no cambió el interruptor; null si no se intentó o salió bien. */
  protected readonly failureText = computed(() => {
    const failure = this.push.failure();
    return failure ? FAILURE_TEXT[failure] : null;
  });

  /** De quién es el permiso que hay que revisar si el aviso no llega. */
  protected readonly permissionOwner = computed(() =>
    this.install.isStandalone() ? 'Guizada Aliaga' : 'tu navegador',
  );

  protected async toggle(): Promise<void> {
    this.testState.set('idle');
    if (this.isOn()) {
      await this.push.disable();
    } else {
      await this.push.enable();
    }
  }

  protected async sendTest(): Promise<void> {
    if (this.testState() === 'sending') {
      return;
    }
    this.testState.set('sending');
    try {
      const delivered = await this.push.sendTest();
      this.testState.set(delivered > 0 ? 'sent' : 'none');
    } catch {
      this.testState.set('error');
    }
  }
}
