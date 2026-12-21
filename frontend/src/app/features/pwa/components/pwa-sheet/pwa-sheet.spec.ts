import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSheetComponent } from './pwa-sheet';
import type { PwaSheetMode } from '../../services/pwa-sheet.service';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';

function setup(mode: PwaSheetMode, status: PushStatus = 'off', isIos = false) {
  const state = signal<PushStatus>(status);
  const push = {
    status: state,
    busy: signal(false),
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
      { provide: PwaInstallService, useValue: { isIos } },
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

  it('instalar: los tres pasos de Safari', () => {
    const { root } = setup('install');

    expect(root.querySelector('h2')?.textContent).toContain('Instala la app en tu iPhone');
    const steps = Array.from(root.querySelectorAll('.steps__item')).map((li) => li.textContent);
    expect(steps).toHaveLength(3);
    expect(steps[0]).toContain('Compartir');
    expect(steps[1]).toContain('Agregar a inicio');
    expect(steps[2]).toContain('vuelve a iniciar sesión');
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
      const { root, switchButton } = setup('notifications', 'blocked', true);

      expect(switchButton()).toBeNull();
      expect(root.querySelector('.sheet__note')?.textContent).toContain(
        'Ajustes → Notificaciones → Guizada Aliaga',
      );
    });

    it('bloqueados en Android: los pasos de la app y del navegador', () => {
      const { root } = setup('notifications', 'blocked', false);

      expect(root.querySelector('.sheet__note')?.textContent).toContain('Información de la app');
    });

    it('Cerrar cierra la hoja', () => {
      const { root, closed } = setup('notifications', 'on');

      root.querySelector<HTMLButtonElement>('.sheet__actions button')!.click();

      expect(closed).toHaveBeenCalled();
    });
  });
});
