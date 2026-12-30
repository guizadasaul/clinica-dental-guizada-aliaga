import { Injectable, inject, signal } from '@angular/core';
import { PushNotificationsService } from './push-notifications.service';

/**
 * Cerrar sesión apaga los avisos de este dispositivo. A quien los tiene
 * activos se le dice antes; a los demás no se les pregunta nada. La ventana
 * la dibuja el panel (`app-logout-dialog`).
 */
@Injectable({ providedIn: 'root' })
export class LogoutConfirmService {
  private readonly push = inject(PushNotificationsService);
  private resolve: ((leave: boolean) => void) | null = null;

  readonly asking = signal(false);

  /** true si se puede cerrar la sesión. */
  ask(): Promise<boolean> {
    if (!this.push.receivesHere()) {
      return Promise.resolve(true);
    }
    // Dos toques seguidos: la primera pregunta queda sin efecto.
    this.resolve?.(false);
    this.asking.set(true);
    return new Promise((resolve) => {
      this.resolve = resolve;
    });
  }

  answer(leave: boolean): void {
    this.asking.set(false);
    this.resolve?.(leave);
    this.resolve = null;
  }
}
