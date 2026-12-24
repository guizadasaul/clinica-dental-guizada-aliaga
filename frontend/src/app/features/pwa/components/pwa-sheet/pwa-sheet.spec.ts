import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSheetComponent } from './pwa-sheet';
import type { PwaSheetMode } from '../../services/pwa-sheet.service';
import {
  PushNotificationsService,
  type PushFailure,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import type { MobileBrowser } from '../../utils/mobile-browser.util';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';

interface DeviceOptions {
  isIos?: boolean;
  browser?: MobileBrowser;
  standalone?: boolean;
}

function setup(mode: PwaSheetMode, status: PushStatus = 'off', device: DeviceOptions = {}) {
  const state = signal<PushStatus>(status);
  const push = {
    status: state,
    busy: signal(false),
    failure: signal<PushFailure | null>(null),
    enable: vi.fn(async () => {
      state.set('on');
      return 'on' as PushStatus;
    }),
    disable: vi.fn(async () => {
      state.set('off');
    }),
    sendTest: vi.fn(async () => 1),
  };
  const scrollLock = { lock: vi.fn(), unlock: vi.fn() };
  TestBed.configureTestingModule({
    imports: [PwaSheetComponent],
    providers: [
      { provide: PushNotificationsService, useValue: push },
      {
        provide: PwaInstallService,
        useValue: {
          isIos: device.isIos ?? false,
          deviceName: device.isIos ? 'iPhone' : 'celular',
          browser: device.browser ?? 'chrome',
          isStandalone: signal(device.standalone ?? false),
        },
      },
      { provide: ScrollLockService, useValue: scrollLock },
    ],
  });
  const fixture = TestBed.createComponent(PwaSheetComponent);
  fixture.componentRef.setInput('mode', mode);
  const closed = vi.fn();
  fixture.componentInstance.closed.subscribe(closed);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const switchButton = () => root.querySelector<HTMLButtonElement>('[role="switch"]');
  return { fixture, root, push, scrollLock, closed, switchButton };
}

describe('PwaSheetComponent', () => {
  it('bloquea el scroll de la página mientras está abierta', () => {
    const { fixture, scrollLock } = setup('notifications');
    expect(scrollLock.lock).toHaveBeenCalledTimes(1);

    fixture.destroy();
    expect(scrollLock.unlock).toHaveBeenCalledTimes(1);
  });

  it('se cierra con la ✕, con Escape y tocando el fondo, no tocando la hoja', () => {
    const { root, closed } = setup('install');

    root.querySelector<HTMLButtonElement>('.sheet__close')!.click();
    root.querySelector('.sheet')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    root.querySelector<HTMLElement>('.sheet')!.click();
    root.querySelector<HTMLElement>('.sheet__panel')!.click();

    expect(closed).toHaveBeenCalledTimes(3);
  });

  describe('instalar', () => {
    const steps = (root: HTMLElement) =>
      Array.from(root.querySelectorAll('.steps__item > span:last-child')).map((el) =>
        el.textContent?.trim(),
      );
    const copyButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('.copy button');

    /** El portapapeles del navegador; jsdom no tiene uno. */
    function stubClipboard(writeText: (text: string) => Promise<void>) {
      const spy = vi.fn(writeText);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText: spy },
      });
      return spy;
    }

    afterEach(() => {
      Reflect.deleteProperty(navigator, 'clipboard');
    });

    it('en Chrome del iPhone, los pasos de Chrome con lo que hay que tocar destacado', () => {
      const { root } = setup('install', 'needs-install', { isIos: true, browser: 'chrome' });

      expect(root.querySelector('h2')?.textContent).toContain('Instala la app en tu iPhone');
      expect(steps(root)).toHaveLength(4);
      expect(steps(root)[0]).toBe('Toca Compartir, a la derecha de la dirección.');
      expect(root.querySelector('.steps__item strong')?.textContent).toBe('Compartir');
      expect(root.querySelector('.sheet__help')?.textContent).toContain('Copia el enlace');
    });

    it('en la app de Google, copiar el enlace es la acción principal', () => {
      const { root } = setup('install', 'needs-install', { isIos: true, browser: 'embedded' });

      expect(copyButton(root)?.className).toBe('sheet__primary');
      expect(steps(root)[1]).toContain('Abre Safari');
    });

    it('en Firefox de Android, los pasos del menú, sin enlace que copiar', () => {
      const { root } = setup('install', 'off', { browser: 'firefox' });

      expect(root.querySelector('h2')?.textContent).toContain('en este dispositivo');
      expect(steps(root)[0]).toContain('menú del navegador');
      expect(copyButton(root)).toBeNull();
    });

    it('«Copiar enlace» copia la dirección del panel y lo confirma', async () => {
      const writeText = stubClipboard(async () => undefined);
      const { fixture, root } = setup('install', 'needs-install', { isIos: true });

      copyButton(root)!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(writeText).toHaveBeenCalledWith(`${location.origin}/dashboard`);
      expect(copyButton(root)?.textContent).toContain('Enlace copiado');
      expect(root.querySelector('.copy__manual')).toBeNull();
    });

    it('si el navegador no deja copiar, muestra el enlace para copiarlo a mano', async () => {
      stubClipboard(() => Promise.reject(new Error('NotAllowedError')));
      const { fixture, root } = setup('install', 'needs-install', { isIos: true });

      copyButton(root)!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(root.querySelector('.copy__url')?.textContent).toBe(`${location.origin}/dashboard`);
    });
  });

  describe('notificaciones', () => {
    it('el interruptor activa los avisos y anuncia su estado', async () => {
      const { fixture, push, switchButton } = setup('notifications', 'off');
      expect(switchButton()?.getAttribute('aria-checked')).toBe('false');

      switchButton()!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(push.enable).toHaveBeenCalled();
      expect(switchButton()?.getAttribute('aria-checked')).toBe('true');
    });

    it('el interruptor los apaga si estaban activos', async () => {
      const { fixture, push, switchButton } = setup('notifications', 'on');

      switchButton()!.click();
      await fixture.whenStable();

      expect(push.disable).toHaveBeenCalled();
    });

    it.each([
      ['enable', 'No se pudieron activar'],
      ['disable', 'No se pudieron desactivar'],
    ] as const)('si falla (%s) lo dice junto al interruptor', (failure, message) => {
      const { fixture, root, push } = setup('notifications', 'off');

      push.failure.set(failure);
      fixture.detectChanges();

      expect(root.querySelector('[role="alert"]')?.textContent).toContain(message);
    });

    it('mientras cambia, el interruptor no se puede tocar', () => {
      const { fixture, push, switchButton } = setup('notifications', 'off');
      push.busy.set(true);
      fixture.detectChanges();

      expect(switchButton()?.disabled).toBe(true);
    });

    it('el aviso de prueba avisa si salió', async () => {
      const { fixture, root, push } = setup('notifications', 'on');
      const test = root.querySelector<HTMLButtonElement>('.sheet__test button')!;

      test.click();
      fixture.detectChanges();
      expect(test.textContent).toContain('Enviando…');
      test.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(push.sendTest).toHaveBeenCalledTimes(1);
      expect(root.querySelector('.sheet__test-result')?.textContent).toContain('Enviado');
    });

    it.each([
      [true, 'Guizada Aliaga tenga permiso'],
      [false, 'tu navegador tenga permiso'],
    ])('si no llega, dice qué permiso revisar (instalada: %s)', async (standalone, owner) => {
      const { fixture, root } = setup('notifications', 'on', { standalone });

      root.querySelector<HTMLButtonElement>('.sheet__test button')!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      const text = root.querySelector('.sheet__test-result')?.textContent?.replace(/\s+/g, ' ');
      expect(text).toContain(owner);
    });

    it.each([
      [0, 'No encontramos este dispositivo'],
      ['error', 'No se pudo enviar'],
    ] as const)('aviso de prueba: %s', async (result, message) => {
      const { fixture, root, push } = setup('notifications', 'on');
      if (result === 'error') {
        push.sendTest.mockRejectedValue(new Error('sin red'));
      } else {
        push.sendTest.mockResolvedValue(result);
      }

      root.querySelector<HTMLButtonElement>('.sheet__test button')!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(root.querySelector('.sheet__test-result')?.textContent).toContain(message);
    });

    it('sin avisos activos no ofrece la prueba', () => {
      const { root } = setup('notifications', 'off');

      expect(root.querySelector('.sheet__test')).toBeNull();
      expect(root.textContent).toContain('Desactivados');
    });

    it('bloqueados en el iPhone: dónde activarlos en Ajustes, sin interruptor', () => {
      const { root, switchButton } = setup('notifications', 'blocked', { isIos: true });

      expect(switchButton()).toBeNull();
      expect(root.querySelector('.sheet__note')?.textContent).toContain(
        'Ajustes → Notificaciones → Guizada Aliaga',
      );
    });

    it('bloqueados en Android: los pasos de la app y del navegador', () => {
      const { root } = setup('notifications', 'blocked');

      expect(root.querySelector('.sheet__note')?.textContent).toContain('Información de la app');
    });

    it('Cerrar cierra la hoja', () => {
      const { root, closed } = setup('notifications', 'on');

      root.querySelector<HTMLButtonElement>('.sheet__actions button')!.click();

      expect(closed).toHaveBeenCalled();
    });
  });
});
