import { Injectable, computed, inject } from '@angular/core';
import { PushNotificationsService } from './push-notifications.service';
import { PwaInstallService } from './pwa-install.service';

/**
 * Dónde se habla de la app: en el celular o la tablet y dentro de la app ya
 * instalada. En el navegador de la computadora el panel no ofrece instalarla
 * ni activar los avisos. Una sola regla para el inicio, el menú, «Mi perfil» y
 * «Mis datos».
 */
@Injectable({ providedIn: 'root' })
export class PwaOfferService {
  private readonly install = inject(PwaInstallService);
  private readonly push = inject(PushNotificationsService);

  /** Aquí se ofrece instalar la app y activar los avisos. */
  readonly offered = computed(() => this.install.isHandheld || this.install.isStandalone());

  /**
   * Aquí hay algo que mostrar: lo de arriba o, en una computadora donde los
   * avisos ya estaban activos, la forma de apagarlos.
   */
  readonly visible = computed(() => this.offered() || this.push.status() === 'on');
}
