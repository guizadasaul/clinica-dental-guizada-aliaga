import { DOCUMENT, DestroyRef, Injectable, inject, signal } from '@angular/core';
import { SwUpdate, type VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';
import { RELOAD_PAGE } from '../pwa.tokens';

/**
 * Versión nueva de la app instalada. El service worker baja cada deploy en
 * segundo plano; cuando está lista, el panel muestra un aviso para cargarla.
 * No recarga solo, para no perder lo que la persona está escribiendo: si
 * cierra el aviso, la versión nueva entra igual la próxima vez que abra la app.
 */
@Injectable({ providedIn: 'root' })
export class AppUpdateService {
  private readonly swUpdate = inject(SwUpdate);
  private readonly document = inject(DOCUMENT);
  private readonly reloadPage = inject(RELOAD_PAGE);

  /** true cuando hay una versión nueva descargada y lista para usarse. */
  readonly updateReady = signal(false);

  constructor() {
    if (!this.swUpdate.isEnabled) {
      return;
    }
    const destroyRef = inject(DestroyRef);

    const versionSub = this.swUpdate.versionUpdates
      .pipe(filter((event): event is VersionReadyEvent => event.type === 'VERSION_READY'))
      .subscribe(() => this.updateReady.set(true));

    // El caché quedó inconsistente (por ejemplo, el navegador borró parte de
    // los archivos): la versión que corre ya no puede cargar sus pantallas.
    const brokenSub = this.swUpdate.unrecoverable.subscribe(() => this.reloadPage());

    // Una app instalada puede quedar abierta días en segundo plano: al volver
    // a ella se busca si hubo un deploy mientras tanto.
    const onVisible = () => {
      if (this.document.visibilityState === 'visible') {
        this.swUpdate.checkForUpdate().catch(() => undefined);
      }
    };
    this.document.addEventListener('visibilitychange', onVisible);

    destroyRef.onDestroy(() => {
      versionSub.unsubscribe();
      brokenSub.unsubscribe();
      this.document.removeEventListener('visibilitychange', onVisible);
    });
  }

  async applyUpdate(): Promise<void> {
    try {
      await this.swUpdate.activateUpdate();
    } finally {
      this.reloadPage();
    }
  }

  dismiss(): void {
    this.updateReady.set(false);
  }
}
