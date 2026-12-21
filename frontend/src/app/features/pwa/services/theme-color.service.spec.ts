import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { PANEL_THEME_COLOR, ThemeColorService } from './theme-color.service';

function setup() {
  const events = new Subject<unknown>();
  TestBed.configureTestingModule({
    providers: [{ provide: Router, useValue: { events } }],
  });
  TestBed.inject(ThemeColorService);
  const end = (url: string) => events.next(new NavigationEnd(1, url, url));
  return { events, end };
}

describe('ThemeColorService', () => {
  let meta: HTMLMetaElement;

  beforeEach(() => {
    meta = document.createElement('meta');
    meta.name = 'theme-color';
    meta.content = '#fff9ed';
    document.head.appendChild(meta);
  });

  afterEach(() => meta.remove());

  it('en el panel la barra del navegador va negra y fuera de él vuelve al crema', () => {
    const { end } = setup();

    end('/dashboard?seccion=schedule');
    expect(meta.content).toBe(PANEL_THEME_COLOR);

    end('/auth/login');
    expect(meta.content).toBe('#fff9ed');
  });

  it('solo cambia cuando la navegación terminó', () => {
    const { events } = setup();

    events.next(new NavigationStart(1, '/dashboard'));

    expect(meta.content).toBe('#fff9ed');
  });

  it('no toca la etiqueta de la app instalada (la que tiene media)', () => {
    const standalone = document.createElement('meta');
    standalone.name = 'theme-color';
    standalone.setAttribute('media', '(display-mode: standalone)');
    standalone.content = '#123456';
    document.head.prepend(standalone);
    const { end } = setup();

    end('/dashboard');

    expect(standalone.content).toBe('#123456');
    expect(meta.content).toBe(PANEL_THEME_COLOR);
    standalone.remove();
  });

  it('sin la etiqueta no hace nada', () => {
    meta.remove();

    expect(() => setup().end('/dashboard')).not.toThrow();
  });
});
