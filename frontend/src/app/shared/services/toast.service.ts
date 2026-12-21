import { Injectable, signal } from '@angular/core';

/** Cuánto queda a la vista un aviso; con "Deshacer", lo justo para arrepentirse. */
const DEFAULT_DURATION_MS = 6000;

export interface ToastOptions {
  /** Si está, el aviso ofrece "Deshacer" y lo llama al tocarlo. */
  readonly undo?: () => void | Promise<void>;
  readonly durationMs?: number;
}

export interface Toast {
  readonly id: number;
  readonly message: string;
  readonly canUndo: boolean;
}

/**
 * Un aviso por vez, abajo de la pantalla, para lo que ya pasó ("Comentario
 * aprobado") con la opción de deshacerlo. Lo muestra <app-toast-host>, que
 * vive en el shell del panel.
 */
@Injectable({ providedIn: 'root' })
export class ToastService {
  readonly current = signal<Toast | null>(null);

  private sequence = 0;
  private undoFn: (() => void | Promise<void>) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  show(message: string, options: ToastOptions = {}): void {
    this.clearTimer();
    this.sequence += 1;
    this.undoFn = options.undo ?? null;
    this.current.set({ id: this.sequence, message, canUndo: this.undoFn !== null });
    const id = this.sequence;
    this.timer = setTimeout(() => {
      if (this.current()?.id === id) {
        this.dismiss();
      }
    }, options.durationMs ?? DEFAULT_DURATION_MS);
  }

  dismiss(): void {
    this.clearTimer();
    this.undoFn = null;
    this.current.set(null);
  }

  /** Corre el deshacer una sola vez (dos toques seguidos no lo repiten) y cierra el aviso. */
  async undo(): Promise<void> {
    const fn = this.undoFn;
    this.dismiss();
    if (fn) {
      await fn();
    }
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
