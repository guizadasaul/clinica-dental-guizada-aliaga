import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaSheetComponent, type PwaSheetMode } from '../pwa-sheet/pwa-sheet';

const STATUS_LABEL: Record<string, string> = {
  on: 'Activadas',
  off: 'Desactivadas',
  blocked: 'Bloqueadas',
};

/**
 * El lugar fijo de la app instalable, igual para los tres roles: en el pie
 * del menú, junto a la cuenta. «Notificaciones» con su estado y, mientras no
 * esté instalada, «Instalar app».
 */
@Component({
  selector: 'app-pwa-sidebar-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PwaSheetComponent],
  templateUrl: './pwa-sidebar-actions.html',
  styleUrl: './pwa-sidebar-actions.scss',
})
export class PwaSidebarActionsComponent {
  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);

  protected readonly sheet = signal<PwaSheetMode | null>(null);

  /** null: en este navegador no hay avisos que configurar (o hay que instalar antes). */
  protected readonly statusLabel = computed(() => STATUS_LABEL[this.push.status()] ?? null);

  protected async onInstall(): Promise<void> {
    if (this.install.canPromptInstall()) {
      await this.install.promptInstall();
    } else {
      this.sheet.set('install');
    }
  }
}
