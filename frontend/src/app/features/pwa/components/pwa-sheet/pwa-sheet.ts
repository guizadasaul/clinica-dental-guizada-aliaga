import {
  ChangeDetectionStrategy,
  Component,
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

/**
 * Hoja de la app instalable: los pasos para instalarla en el iPhone, o el
 * interruptor de avisos de este dispositivo con su aviso de prueba. En el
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
