import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaOfferService } from '../../services/pwa-offer.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';
import { STATUS_LABEL } from '../../pwa-texts';

/**
 * El lugar fijo de la app instalable para el administrador, que no tiene una
 * pantalla de perfil: junto a la cuenta, «Notificaciones» con su estado y,
 * mientras no esté instalada, «Instalar app». El doctor y el paciente las
 * tienen en «Mi perfil» y «Mis datos» (`app-pwa-device-section`). En el
 * navegador de la computadora no aparecen (`PwaOfferService`). `sidebar`:
 * filas del menú lateral negro. `menu`: ítems de un menú desplegable claro (la
 * cuenta en el celular).
 */
@Component({
  selector: 'app-pwa-sidebar-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pwa-sidebar-actions.html',
  styleUrl: './pwa-sidebar-actions.scss',
})
export class PwaSidebarActionsComponent {
  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);
  protected readonly sheet = inject(PwaSheetService);
  protected readonly offer = inject(PwaOfferService);

  readonly variant = input<'sidebar' | 'menu'>('sidebar');
  /** Se eligió una fila: el menú de la cuenta se cierra (también con Enter o Espacio). */
  readonly picked = output<void>();
  protected readonly itemRole = computed(() => (this.variant() === 'menu' ? 'menuitem' : null));

  /** null: aquí no hay avisos que configurar (o hay que instalar antes). */
  protected readonly statusLabel = computed(() =>
    this.offer.visible() ? (STATUS_LABEL[this.push.status()] ?? null) : null,
  );

  protected openNotifications(): void {
    this.picked.emit();
    this.sheet.open('notifications');
  }

  protected async onInstall(): Promise<void> {
    this.picked.emit();
    if (this.install.canPromptInstall()) {
      await this.install.promptInstall();
    } else {
      this.sheet.open('install');
    }
  }
}
