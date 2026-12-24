import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  input,
  output,
  viewChild,
} from '@angular/core';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import type { PwaSheetMode } from '../../services/pwa-sheet.service';
import { installGuide } from '../../install-guide';
import { PwaInstallStepsComponent } from '../pwa-install-steps/pwa-install-steps';
import { PwaPushSettingsComponent } from '../pwa-push-settings/pwa-push-settings';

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
  imports: [PwaInstallStepsComponent, PwaPushSettingsComponent],
  templateUrl: './pwa-sheet.html',
  styleUrl: './pwa-sheet.scss',
})
export class PwaSheetComponent {
  readonly mode = input.required<PwaSheetMode>();
  readonly closed = output<void>();

  /** Los pasos de este navegador: aquí, solo para el título y el botón de cierre. */
  protected readonly guide = installGuide(inject(PwaInstallService));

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
}
