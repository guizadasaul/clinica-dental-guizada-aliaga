import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AppUpdateService } from '../../services/app-update.service';

/**
 * Aviso flotante de versión nueva. Flota en vez de ocupar lugar arriba del
 * contenido: si empujara la página al aparecer, movería lo que la persona
 * está leyendo o tocando.
 */
@Component({
  selector: 'app-update-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './update-banner.html',
  styleUrl: './update-banner.scss',
})
export class UpdateBannerComponent {
  protected readonly updates = inject(AppUpdateService);
  protected readonly updating = signal(false);

  protected async update(): Promise<void> {
    if (this.updating()) {
      return;
    }
    this.updating.set(true);
    await this.updates.applyUpdate();
  }
}
