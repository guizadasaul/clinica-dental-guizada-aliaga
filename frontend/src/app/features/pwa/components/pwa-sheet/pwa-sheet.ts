import {
  ChangeDetectionStrategy,
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import { PushNotificationsService } from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import type { PwaSheetMode } from '../../services/pwa-sheet.service';
import { installGuide } from '../../install-guide';
import { FAILURE_TEXT } from '../../pwa-texts';

/**
 * Hoja de la app instalable: los pasos para instalarla desde el navegador que
 * se está usando (`installGuide`), o el interruptor de avisos de este
 * dispositivo con su aviso de prueba. En el
 * celular sube desde abajo; en escritorio va centrada.
 */
@Component({
  selector: 'app-pwa-sheet',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './pwa-sheet.html',
  styleUrl: './pwa-sheet.scss',
})
export class PwaSheetComponent {
  readonly mode = input.required<PwaSheetMode>();
  readonly closed = output<void>();

  protected readonly push = inject(PushNotificationsService);
  protected readonly install = inject(PwaInstallService);

  protected readonly isOn = computed(() => this.push.status() === 'on');
  protected readonly testState = signal<'idle' | 'sending' | 'sent' | 'none' | 'error'>('idle');

  protected readonly guide = installGuide(this.install);
  /** Lo que se copia para seguir en otro navegador: el panel, no esta página. */
  protected readonly appLink = `${inject(DOCUMENT).location.origin}/dashboard`;
  protected readonly copyState = signal<'idle' | 'copied' | 'error'>('idle');

  /** Por qué no cambió el interruptor; null si no se intentó o salió bien. */
  protected readonly failureText = computed(() => {
    const failure = this.push.failure();
    return failure ? FAILURE_TEXT[failure] : null;
  });

  /** De quién es el permiso que hay que revisar si el aviso no llega. */
  protected readonly permissionOwner = computed(() =>
    this.install.isStandalone() ? 'Guizada Aliaga' : 'tu navegador',
  );

  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  constructor() {
    const scrollLock = inject(ScrollLockService);
    scrollLock.lock();
    inject(DestroyRef).onDestroy(() => scrollLock.unlock());
    afterNextRender(() => this.title()?.nativeElement.focus());
  }

  protected close(): void {
    this.closed.emit();
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.close();
    }
  }

  protected async copyLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.appLink);
      this.copyState.set('copied');
    } catch {
      // Algunos navegadores de otras apps no dejan copiar: queda el enlace a
      // la vista para copiarlo a mano.
      this.copyState.set('error');
    }
  }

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
