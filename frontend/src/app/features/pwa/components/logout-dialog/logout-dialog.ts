import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  inject,
  output,
  viewChild,
} from '@angular/core';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';
import { PwaInstallService } from '../../services/pwa-install.service';

/** «Si cierras sesión, dejas de recibir avisos»: solo para quien los tiene activos aquí. */
@Component({
  selector: 'app-logout-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './logout-dialog.html',
  styleUrl: './logout-dialog.scss',
})
export class LogoutDialogComponent {
  /** true: cerrar la sesión; false: seguir adentro. */
  readonly answered = output<boolean>();

  protected readonly device = inject(PwaInstallService).deviceName;
  private readonly title = viewChild<ElementRef<HTMLElement>>('title');

  constructor() {
    const scrollLock = inject(ScrollLockService);
    scrollLock.lock();
    inject(DestroyRef).onDestroy(() => scrollLock.unlock());
    afterNextRender(() => this.title()?.nativeElement.focus());
  }

  protected onBackdropClick(event: MouseEvent): void {
    if (event.target === event.currentTarget) {
      this.answered.emit(false);
    }
  }
}
