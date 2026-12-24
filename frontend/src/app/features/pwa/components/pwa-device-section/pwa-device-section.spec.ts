import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaDeviceSectionComponent } from './pwa-device-section';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';

interface SetupOptions {
  role?: 'odontologist' | 'patient' | 'admin';
  standalone?: boolean;
  canPrompt?: boolean;
  iosBrowser?: boolean;
  /** El navegador de una computadora. */
  computer?: boolean;
}

function setup(status: PushStatus, options: SetupOptions = {}) {
  const isStandalone = signal(options.standalone ?? false);
  const canPromptInstall = signal(options.canPrompt ?? false);
  const needsManualInstall = signal(options.iosBrowser ?? false);
  const install = {
    isIos: options.iosBrowser ?? false,
    isHandheld: !options.computer,
    isStandalone,
    canPromptInstall,
    needsManualInstall,
    canInstall: computed(() => canPromptInstall() || needsManualInstall()),
    promptInstall: vi.fn(async () => true),
  };
  const push = {
    status: signal<PushStatus>(status),
    busy: signal(false),
    enable: vi.fn(),
    disable: vi.fn(),
    sendTest: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [PwaDeviceSectionComponent],
    providers: [
      { provide: PushNotificationsService, useValue: push },
      { provide: PwaInstallService, useValue: install },
    ],
  });
  const fixture = TestBed.createComponent(PwaDeviceSectionComponent);
  fixture.componentRef.setInput('role', options.role ?? 'odontologist');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const row = (name: 'install' | 'notifications') =>
    root.querySelector<HTMLElement>(`[data-row="${name}"]`)!;
  const text = (name: 'install' | 'notifications') =>
    row(name).querySelector('.device__value')?.textContent?.replace(/\s+/g, ' ').trim();
  const button = (name: 'install' | 'notifications') =>
    row(name).querySelector<HTMLButtonElement>('button');
  const sheet = TestBed.inject(PwaSheetService);
  return { fixture, root, install, push, sheet, row, text, button };
}

describe('PwaDeviceSectionComponent', () => {
  it('lleva su título y siempre las dos filas, con el botón dentro del <dd>', () => {
    const { root, button } = setup('on', { canPrompt: true });

    expect(root.querySelector('h2')?.textContent).toContain('La app en este dispositivo');
    expect([...root.querySelectorAll('dt')].map((dt) => dt.textContent?.trim())).toEqual([
      'Instalar la app',
      'Notificaciones',
    ]);
    expect(button('install')?.parentElement?.tagName).toBe('DD');
    expect(button('notifications')?.parentElement?.tagName).toBe('DD');
    // Dentro de cada grupo del <dl> solo hay <dt> y <dd>.
    const stray = [...root.querySelectorAll('dl > div > *')].filter(
      (el) => !['DT', 'DD'].includes(el.tagName),
    );
    expect(stray).toHaveLength(0);
  });

  it('sin avisos y sin forma de instalar no queda vacía: las dos filas lo explican en texto', () => {
    const { root, text } = setup('unavailable');

    expect(root.querySelectorAll('.device__row')).toHaveLength(2);
    expect(text('install')).toContain('Este navegador no ofrece instalarla');
    expect(text('notifications')).toBe('Por ahora no están disponibles en este navegador.');
    expect(root.querySelector('button')).toBeNull();
  });

  describe('en el navegador de la computadora', () => {
    it.each(['unavailable', 'off', 'blocked'] as const)(
      'con los avisos %s no aparece nada, aunque Chrome deje instalarla',
      (status) => {
        const { root } = setup(status, { computer: true, canPrompt: true });

        expect(root.textContent?.trim()).toBe('');
      },
    );

    it('si los avisos ya estaban activos ahí, queda solo cómo apagarlos', () => {
      const { root, text, button } = setup('on', { computer: true, canPrompt: true });

      expect([...root.querySelectorAll('dt')].map((dt) => dt.textContent?.trim())).toEqual([
        'Notificaciones',
      ]);
      expect(root.textContent).not.toContain('Instala');
      expect(text('notifications')).toContain('Activadas');
      expect(button('notifications')?.textContent).toContain('Cambiar');
    });

    it('en la app ya instalada en la computadora están las dos filas', () => {
      const { root } = setup('off', { computer: true, standalone: true });

      expect(root.querySelectorAll('.device__row')).toHaveLength(2);
    });
  });

  describe('fila «Instalar la app»', () => {
    it('con la app ya instalada lo dice, sin botón', () => {
      // Instalada en un iPhone: lo que cuenta es que ya se está usando así.
      const { text, button } = setup('off', { standalone: true, canPrompt: true });

      expect(text('install')).toBe('Ya la estás usando instalada.');
      expect(button('install')).toBeNull();
    });

    it('en Android, Chrome o Edge, «Instalar» abre la ventana del navegador', async () => {
      const { fixture, install, sheet, button } = setup('off', { canPrompt: true });

      expect(button('install')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Instalar la app');
      button('install')!.click();
      await fixture.whenStable();

      expect(install.promptInstall).toHaveBeenCalledTimes(1);
      expect(sheet.mode()).toBeNull();
    });

    it('en el iPhone sin instalar, «Cómo instalarla» abre los pasos', async () => {
      const { fixture, install, sheet, text, button } = setup('needs-install', {
        iosBrowser: true,
      });

      expect(text('install')).toContain('menú Compartir');
      expect(button('install')?.textContent).toContain('Cómo instalarla');
      button('install')!.click();
      await fixture.whenStable();

      expect(install.promptInstall).not.toHaveBeenCalled();
      expect(sheet.mode()).toBe('install');
    });

    it('si el navegador no ofrece instalarla, lo explica sin botón', () => {
      const { text, button } = setup('off');

      expect(text('install')).toContain('Este navegador no ofrece instalarla');
      expect(button('install')).toBeNull();
    });
  });

  describe('fila «Notificaciones»', () => {
    it.each([
      ['on', 'Activadas', 'Cambiar las notificaciones'],
      ['off', 'Desactivadas', 'Activar las notificaciones'],
      ['blocked', 'Bloqueadas', 'Cómo desbloquearlas'],
    ] as const)('con los avisos %s dice «%s» y el botón abre la hoja', (status, label, action) => {
      const { push, sheet, row, text, button } = setup(status);

      expect(row('notifications').querySelector('.device__state')?.textContent).toContain(label);
      expect(text('notifications')).toContain('cada reserva y de cada pago con QR');
      expect(button('notifications')?.textContent?.replace(/\s+/g, ' ').trim()).toBe(action);

      button('notifications')!.click();

      expect(sheet.mode()).toBe('notifications');
      // El permiso y el interruptor viven en la hoja: la fila no activa nada.
      expect(push.enable).not.toHaveBeenCalled();
      expect(push.disable).not.toHaveBeenCalled();
    });

    it('solo «Activadas» va marcado como encendido', () => {
      expect(setup('on').root.querySelector('.device__state--on')).not.toBeNull();
      TestBed.resetTestingModule();
      expect(setup('off').root.querySelector('.device__state--on')).toBeNull();
    });

    it('en el iPhone sin instalar explica que llegan solo a la app instalada, sin botón', () => {
      const { text, button } = setup('needs-install', { iosBrowser: true });

      expect(text('notifications')).toBe('En el iPhone llegan solo a la app instalada.');
      expect(button('notifications')).toBeNull();
    });

    it('si el navegador no tiene avisos lo dice, sin botón', () => {
      const { row, text, button } = setup('unavailable', { canPrompt: true });

      expect(text('notifications')).toBe('Por ahora no están disponibles en este navegador.');
      expect(row('notifications').querySelector('.device__state')).toBeNull();
      expect(button('notifications')).toBeNull();
    });

    it.each([
      ['odontologist', 'cada reserva y de cada pago con QR'],
      ['patient', 'Te recordamos tus citas'],
      ['admin', 'comentario por aprobar'],
    ] as const)('a %s le dice para qué le sirven', (role, benefit) => {
      expect(setup('off', { role }).text('notifications')).toContain(benefit);
    });

    it('si el estado cambia (se activaron en la hoja), la fila lo refleja', () => {
      const { fixture, push, row, button } = setup('off');

      push.status.set('on');
      fixture.detectChanges();

      expect(row('notifications').querySelector('.device__state')?.textContent).toContain(
        'Activadas',
      );
      expect(button('notifications')?.textContent).toContain('Cambiar');
    });
  });

  it('con la sección más angosta que 34rem (una tablet con el menú lateral), las filas toman la forma del celular', () => {
    // jsdom no evalúa @container: se revisan las reglas compiladas del componente.
    const def = (PwaDeviceSectionComponent as unknown as { ɵcmp: { styles: string[] } }).ɵcmp;
    const css = def.styles.join('\n').replaceAll(/\s+/g, ' ');

    expect(css).toMatch(/\.device__rows(?![\w-])[^{]*\{ ?container: ?settings-rows ?\/ ?inline-size/);
    expect(css).toMatch(
      /@container settings-rows \(max-width: ?34rem\) ?\{ ?\.device__row(?![\w-])[^{]*\{ ?grid-template-columns: ?minmax\(0, ?1fr\) auto/,
    );
  });
});
