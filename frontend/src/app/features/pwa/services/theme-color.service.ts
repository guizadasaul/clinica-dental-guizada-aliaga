import { DOCUMENT, DestroyRef, Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';

/** Color de la barra del navegador en el panel: el negro de su barra superior. */
export const PANEL_THEME_COLOR = '#000000';

/**
 * En el navegador del celular, la barra de arriba toma el negro del panel
 * mientras se lo ve; en el resto (landing, login) vuelve al crema de
 * index.html. Instalada, la app ya usa el negro (etiqueta con media en
 * index.html, que esto no toca).
 */
@Injectable({ providedIn: 'root' })
export class ThemeColorService {
  constructor() {
    const meta = inject(DOCUMENT).querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]:not([media])',
    );
    if (!meta) {
      return;
    }
    const base = meta.content;
    const subscription = inject(Router)
      .events.pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        meta.content = event.urlAfterRedirects.startsWith('/dashboard') ? PANEL_THEME_COLOR : base;
      });
    inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
  }
}
