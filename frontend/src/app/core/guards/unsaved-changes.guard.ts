import type { CanDeactivateFn } from '@angular/router';

/** Pantallas con un formulario que se puede abandonar a la mitad. */
export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
  /** Qué se pierde, si la pantalla ya guardó una parte; sin esto, el aviso general. */
  unsavedChangesMessage?(): string;
}

export const UNSAVED_CHANGES_MESSAGE =
  'Tienes cambios sin guardar. Si sales, se pierden. ¿Salir de todos modos?';

/**
 * Atrás, el menú o cualquier enlace ya no tiran lo escrito sin avisar: si la
 * pantalla tiene cambios sin guardar, pregunta antes de salir.
 */
export const unsavedChangesGuard: CanDeactivateFn<Partial<HasUnsavedChanges>> = (component) =>
  !component?.hasUnsavedChanges?.() ||
  globalThis.confirm(component.unsavedChangesMessage?.() ?? UNSAVED_CHANGES_MESSAGE);
