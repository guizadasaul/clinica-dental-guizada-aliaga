import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SwUpdate } from '@angular/service-worker';
import { BEFORE_LOGOUT } from '../../auth/application/before-logout.token';
import { providePwa } from './pwa.providers';
import { PushNotificationsService } from './services/push-notifications.service';

describe('providePwa', () => {
  function setup() {
    const push = { forgetDevice: vi.fn().mockResolvedValue(undefined) };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        providePwa(),
        { provide: PushNotificationsService, useValue: push },
      ],
    });
    return { push };
  }

  it('registra el service worker (apagado fuera de un build de producción)', () => {
    setup();

    expect(TestBed.inject(SwUpdate).isEnabled).toBe(false);
  });

  it('al cerrar sesión, el dispositivo deja de recibir los avisos de la cuenta', async () => {
    const { push } = setup();
    const tasks = TestBed.inject(BEFORE_LOGOUT);

    expect(tasks).toHaveLength(1);
    await tasks[0]();

    expect(push.forgetDevice).toHaveBeenCalled();
  });

  it('desde el arranque escucha el aviso de instalación del navegador', () => {
    const listen = vi.spyOn(window, 'addEventListener');
    setup();

    // Inyectar cualquier cosa inicializa el módulo y corre los inicializadores.
    TestBed.inject(SwUpdate);

    expect(listen.mock.calls.some(([type]) => type === 'beforeinstallprompt')).toBe(true);
    listen.mockRestore();
  });
});
