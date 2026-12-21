import { DOCUMENT, InjectionToken, inject } from '@angular/core';

/**
 * Recarga la página. Es un token para poder reemplazarlo en los tests: jsdom
 * no implementa `location.reload()`.
 */
export const RELOAD_PAGE = new InjectionToken<() => void>('RELOAD_PAGE', {
  providedIn: 'root',
  factory: () => {
    const document = inject(DOCUMENT);
    return () => document.location.reload();
  },
});
