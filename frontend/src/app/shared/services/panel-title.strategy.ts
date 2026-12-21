import { Injectable, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { TitleStrategy, type RouterStateSnapshot } from '@angular/router';

const SUFFIX = 'Clínica Guizada Aliaga';

/**
 * El título de la pestaña del navegador sale del `title` de la ruta y repite
 * el nombre de la sección del menú ("Agenda · Clínica Guizada Aliaga"). Las
 * rutas sin título (la landing) conservan el de index.html.
 */
@Injectable({ providedIn: 'root' })
export class PanelTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly defaultTitle = this.title.getTitle();

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const routeTitle = this.buildTitle(snapshot);
    this.title.setTitle(routeTitle ? `${routeTitle} · ${SUFFIX}` : this.defaultTitle);
  }

  /** Para una pantalla cuyo nombre llega con los datos (la ficha de un paciente). */
  setPageTitle(pageTitle: string): void {
    this.title.setTitle(`${pageTitle} · ${SUFFIX}`);
  }
}
