import { Injectable, signal } from '@angular/core';

export type PwaSheetMode = 'install' | 'notifications';

/**
 * Qué hoja de la app instalable está abierta. La hoja se dibuja una sola vez,
 * en la raíz de la app (`app-pwa-sheet-host`): abierta desde un menú o una
 * barra fija, quedaría atrapada debajo de otras barras del panel.
 */
@Injectable({ providedIn: 'root' })
export class PwaSheetService {
  readonly mode = signal<PwaSheetMode | null>(null);

  open(mode: PwaSheetMode): void {
    this.mode.set(mode);
  }

  close(): void {
    this.mode.set(null);
  }
}
