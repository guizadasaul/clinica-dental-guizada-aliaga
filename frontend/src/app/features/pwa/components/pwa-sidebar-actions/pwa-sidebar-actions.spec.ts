import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSidebarActionsComponent } from './pwa-sidebar-actions';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';

function setup(status: PushStatus, options: { canPrompt?: boolean; iosBrowser?: boolean } = {}) {
  const canPromptInstall = signal(options.canPrompt ?? false);
  const needsManualInstall = signal(options.iosBrowser ?? false);
  const install = {
    isIos: options.iosBrowser ?? false,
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
      { provide: ScrollLockService, useValue: { lock: vi.fn(), unlock: vi.fn() } },
    ],
  });
  const fixture = TestBed.createComponent(PwaSidebarActionsComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const rows = () => Array.from(root.querySelectorAll<HTMLButtonElement>('.row'));
  return { fixture, root, install, rows };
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
    const { fixture, root, rows } = setup('off');

    rows()[0].click();
    fixture.detectChanges();

    expect(root.querySelector('app-pwa-sheet h2')?.textContent).toContain('Notificaciones');
  });

  it('sin avisos posibles en este navegador no muestra nada', () => {
    expect(setup('unavailable').rows()).toHaveLength(0);
  });

  it('en Android ofrece «Instalar app» con la ventana del navegador', () => {
    const { install, rows } = setup('off', { canPrompt: true });

    const installRow = rows().find((row) => row.textContent?.includes('Instalar app'))!;
    installRow.click();

    expect(install.promptInstall).toHaveBeenCalled();
  });

  it('en el iPhone sin instalar, «Instalar app» muestra los pasos', () => {
    const { fixture, root, rows, install } = setup('needs-install', { iosBrowser: true });

    expect(rows()).toHaveLength(1);
    rows()[0].click();
    fixture.detectChanges();

    expect(install.promptInstall).not.toHaveBeenCalled();
    expect(root.querySelector('app-pwa-sheet')?.textContent).toContain('Agregar a inicio');
  });
});
