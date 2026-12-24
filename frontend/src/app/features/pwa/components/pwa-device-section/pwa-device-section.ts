import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { UserRole } from '../../../../auth/models/authenticated-user.model';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaOfferService } from '../../services/pwa-offer.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';
import { ROLE_BENEFIT, STATUS_LABEL } from '../../pwa-texts';

/** El botón de una fila: lo que dice y, para lectores de pantalla, sobre qué actúa. */
interface RowAction {
  readonly label: string;
  readonly about: string;
}

interface InstallRow {
  readonly text: string;
  readonly action: RowAction | null;
}

interface PushRow {
  /** El estado en una palabra («Activadas»); null si aquí no hay avisos que configurar. */
  readonly state: string | null;
  readonly icon: string;
  readonly text: string;
  readonly action: RowAction | null;
}

const INSTALLED: InstallRow = { text: 'Ya la estás usando instalada.', action: null };
const CAN_PROMPT: InstallRow = {
  text: 'Ábrela desde tu pantalla de inicio, como cualquier app.',
  action: { label: 'Instalar', about: ' la app' },
};
const HOW_TO: RowAction = { label: 'Cómo instalarla', about: '' };

const ABOUT_PUSH = ' las notificaciones';
const PUSH_ACTION: Partial<Record<PushStatus, RowAction>> = {
  on: { label: 'Cambiar', about: ABOUT_PUSH },
  off: { label: 'Activar', about: ABOUT_PUSH },
  blocked: { label: 'Cómo desbloquearlas', about: '' },
};

/**
 * «La app en este dispositivo»: la sección de «Mi perfil» (doctor y
 * administrador) y de «Mis datos» (paciente) con las filas «Instalar la app» y «Notificaciones». En el
 * navegador de la computadora no aparece (`PwaOfferService`). Donde aparece,
 * nunca queda vacía: si no hay nada que hacer, la fila lo dice en texto. Los
 * avisos se cambian en la hoja (interruptor, prueba y ayuda), que se abre con
 * `PwaSheetService` y se dibuja una sola vez en la raíz de la app.
 */
@Component({
  selector: 'app-pwa-device-section',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pwa-device-section.html',
  styleUrl: './pwa-device-section.scss',
})
export class PwaDeviceSectionComponent {
  readonly role = input.required<UserRole>();

  private readonly push = inject(PushNotificationsService);
  private readonly install = inject(PwaInstallService);
  private readonly sheet = inject(PwaSheetService);
  protected readonly offer = inject(PwaOfferService);

  protected readonly installRow = computed<InstallRow>(() => {
    if (this.install.isStandalone()) {
      return INSTALLED;
    }
    if (this.install.canPromptInstall()) {
      return CAN_PROMPT;
    }
    const device = this.install.deviceName;
    return {
      text: this.install.isIos
        ? `En el ${device} se agrega a la pantalla de inicio desde el menú Compartir.`
        : 'Ábrela desde tu pantalla de inicio. Se agrega desde el menú del navegador.',
      action: HOW_TO,
    };
  });

  protected readonly pushRow = computed<PushRow>(() => {
    const status = this.push.status();
    const state = STATUS_LABEL[status] ?? null;
    return {
      state,
      icon: status === 'on' ? 'notifications_active' : 'notifications_off',
      text: state ? ROLE_BENEFIT[this.role()] : this.unavailableText(status),
      action: PUSH_ACTION[status] ?? null,
    };
  });

  protected readonly pushOn = computed(() => this.push.status() === 'on');

  /** La ventana del navegador si la ofrece; si no, los pasos de ese navegador. */
  protected async onInstall(): Promise<void> {
    if (this.install.canPromptInstall()) {
      await this.install.promptInstall();
    } else {
      this.sheet.open('install');
    }
  }

  protected openNotifications(): void {
    this.sheet.open('notifications');
  }

  private unavailableText(status: PushStatus): string {
    const device = this.install.deviceName;
    switch (status) {
      case 'checking':
        return 'Comprobando…';
      case 'needs-install':
        return `En el ${device} llegan solo a la app instalada.`;
      case 'needs-update':
        return `Para recibirlas, actualiza tu ${device} a iOS 16.4 o posterior.`;
      default:
        // En el iPhone, la app instalada se presenta igual que el navegador de
        // otra app: ahí no hay que mandar a nadie a Chrome.
        return !this.install.isIos && this.install.browser === 'embedded'
          ? 'Este navegador no las recibe. Abre la página en Chrome.'
          : 'Por ahora no están disponibles en este navegador.';
    }
  }
}
