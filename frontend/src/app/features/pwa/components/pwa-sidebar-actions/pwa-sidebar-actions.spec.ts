import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSidebarActionsComponent } from './pwa-sidebar-actions';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';

function setup(
  status: PushStatus,
  options: {
    canPrompt?: boolean;
    iosBrowser?: boolean;
    computer?: boolean;
    variant?: 'sidebar' | 'menu';
  } = {},
) {
  const canPromptInstall = signal(options.canPrompt ?? false);
  const needsManualInstall = signal(options.iosBrowser ?? false);
  const install = {
    isIos: options.iosBrowser ?? false,
    isHandheld: !options.computer,
    isStandalone: signal(false),
    canPromptInstall,
    needsManualInstall,
    canInstall: computed(() => canPromptInstall() || needsManualInstall()),
    promptInstall: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({
    imports: [PwaSidebarActionsComponent],
    providers: [
      {
        provide: PushNotificationsService,
        useValue: { status: signal(status), busy: signal(false), sendTest: vi.fn() },
      },
      { provide: PwaInstallService, useValue: install },
    ],
  });
  const fixture = TestBed.createComponent(PwaSidebarActionsComponent);
  if (options.variant) {
    fixture.componentRef.setInput('variant', options.variant);
  }
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const rows = () => Array.from(root.querySelectorAll<HTMLButtonElement>('.row'));
  const sheet = TestBed.inject(PwaSheetService);
  return { fixture, root, install, rows, sheet };
}

describe('PwaSidebarActionsComponent', () => {
  it.each([
    ['on', 'Activadas'],
    ['off', 'Desactivadas'],
    ['blocked', 'Bloqueadas'],
  ] as const)('con los avisos %s muestra «Notificaciones» y su estado', (status, label) => {
    const { rows } = setup(status);

    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('Notificaciones');
    expect(rows()[0].textContent).toContain(label);
  });

  it('«Notificaciones» abre la hoja con el interruptor', () => {
    const { rows, sheet } = setup('off');

    rows()[0].click();

    expect(sheet.mode()).toBe('notifications');
  });

  it('elegir una fila lo avisa (el menú de la cuenta se cierra), también con el teclado', () => {
    const { fixture, rows } = setup('off');
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);

    // Enter o Espacio sobre un <button> disparan su click.
    rows()[0].click();

    expect(picked).toHaveBeenCalledTimes(1);
  });

  it('en el menú del pie del panel son filas comunes', () => {
    const { rows } = setup('off', { canPrompt: true });

    expect(rows().every((row) => !row.classList.contains('row--menu'))).toBe(true);
    expect(rows().every((row) => !row.hasAttribute('role'))).toBe(true);
  });

  it('dentro del menú de la cuenta son ítems de menú', () => {
    const { rows } = setup('on', { canPrompt: true, variant: 'menu' });

    expect(rows()).toHaveLength(2);
    expect(rows().every((row) => row.classList.contains('row--menu'))).toBe(true);
    expect(rows().every((row) => row.getAttribute('role') === 'menuitem')).toBe(true);
  });

  it('sin avisos posibles en este navegador no muestra nada', () => {
    expect(setup('unavailable').rows()).toHaveLength(0);
  });

  it('en el navegador de la computadora no ofrece nada; si los avisos ya estaban activos, deja apagarlos', () => {
    expect(setup('off', { computer: true, canPrompt: true }).rows()).toHaveLength(0);
    TestBed.resetTestingModule();

    const { rows } = setup('on', { computer: true, canPrompt: true });
    expect(rows()).toHaveLength(1);
    expect(rows()[0].textContent).toContain('Notificaciones');
  });

  it('en Android ofrece «Instalar app» con la ventana del navegador', () => {
    const { install, rows } = setup('off', { canPrompt: true });

    const installRow = rows().find((row) => row.textContent?.includes('Instalar app'))!;
    installRow.click();

    expect(install.promptInstall).toHaveBeenCalled();
  });

  it('en el iPhone sin instalar, «Instalar app» muestra los pasos', async () => {
    const { rows, install, sheet } = setup('needs-install', { iosBrowser: true });

    expect(rows()).toHaveLength(1);
    rows()[0].click();
    await Promise.resolve();

    expect(install.promptInstall).not.toHaveBeenCalled();
    expect(sheet.mode()).toBe('install');
  });
});
