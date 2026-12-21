import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SwPush } from '@angular/service-worker';
import { BehaviorSubject } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/application/auth.service';
import { PUSH_OWNER_KEY, PushNotificationsService } from './push-notifications.service';
import { PwaInstallService } from './pwa-install.service';

const BASE = `${environment.backendUrl}/notifications/push`;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

function fakeSubscription(endpoint = ENDPOINT): PushSubscription {
  return {
    endpoint,
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'clave', auth: 'secreto' } }),
  } as unknown as PushSubscription;
}

function setup(options: { swEnabled?: boolean; iosBrowser?: boolean; user?: string | null } = {}) {
  const subscription$ = new BehaviorSubject<PushSubscription | null>(null);
  const swPush = {
    isEnabled: options.swEnabled ?? true,
    subscription: subscription$,
    requestSubscription: vi.fn(),
    unsubscribe: vi.fn().mockResolvedValue(undefined),
  };
  const auth = {
    currentUser: signal(options.user ? { id: options.user } : null),
  };
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: SwPush, useValue: swPush },
      { provide: AuthService, useValue: auth },
      {
        provide: PwaInstallService,
        useValue: { needsManualInstall: signal(options.iosBrowser ?? false) },
      },
    ],
  });
  const service = TestBed.inject(PushNotificationsService);
  const http = TestBed.inject(HttpTestingController);
  // El efecto que sigue a la sesión corre una vez al arrancar (sin usuario):
  // que corra ya, y no en el medio de un caso.
  TestBed.tick();
  return { service, http, swPush, subscription$, auth };
}

function setPermission(permission: NotificationPermission): void {
  vi.stubGlobal('Notification', { permission });
}

/** Arranca refresh() y responde la configuración. */
async function refreshWith(
  ctx: ReturnType<typeof setup>,
  config: { enabled: boolean; publicKey: string | null } = { enabled: true, publicKey: 'BPublica' },
): Promise<void> {
  const done = ctx.service.refresh('user-1');
  ctx.http.expectOne(`${BASE}/config`).flush(config);
  await done;
}

describe('PushNotificationsService', () => {
  beforeEach(() => {
    localStorage.clear();
    setPermission('default');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe('estado', () => {
    it('sin sesión: no hay nada que ofrecer y no consulta la API', async () => {
      const { service, http } = setup();

      await service.refresh(null);

      expect(service.status()).toBe('unavailable');
      http.verify();
    });

    it('iPhone en Safari (sin service worker): hay que instalar', async () => {
      const { service } = setup({ swEnabled: false, iosBrowser: true });

      await service.refresh('user-1');

      expect(service.status()).toBe('needs-install');
    });

    it('navegador sin avisos: no ofrece nada', async () => {
      const { service } = setup({ swEnabled: false });

      await service.refresh('user-1');

      expect(service.status()).toBe('unavailable');
    });

    it('con los avisos apagados en la API: no ofrece nada', async () => {
      const ctx = setup();

      await refreshWith(ctx, { enabled: false, publicKey: null });

      expect(ctx.service.status()).toBe('unavailable');
    });

    it('si la configuración no responde, no ofrece nada y la vuelve a pedir', async () => {
      const ctx = setup();
      const first = ctx.service.refresh('user-1');
      ctx.http.expectOne(`${BASE}/config`).flush('error', { status: 500, statusText: 'Error' });
      await first;
      expect(ctx.service.status()).toBe('unavailable');

      await refreshWith(ctx);
      expect(ctx.service.status()).toBe('off');
    });

    it('con el permiso negado: bloqueados', async () => {
      setPermission('denied');
      const ctx = setup();

      await refreshWith(ctx);

      expect(ctx.service.status()).toBe('blocked');
    });

    it('sin suscripción en el dispositivo: desactivados', async () => {
      const ctx = setup();

      await refreshWith(ctx);

      expect(ctx.service.status()).toBe('off');
    });

    it('si esta cuenta ya los había activado aquí, los re-sincroniza y quedan activos', async () => {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'user-1');
      const ctx = setup();
      ctx.subscription$.next(fakeSubscription());

      const done = ctx.service.refresh('user-1');
      ctx.http.expectOne(`${BASE}/config`).flush({ enabled: true, publicKey: 'BPublica' });
      const save = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`));
      expect(save.request.method).toBe('POST');
      save.flush(null);
      await done;

      expect(ctx.service.status()).toBe('on');
    });

    it('una suscripción de otra cuenta en el mismo dispositivo no se activa sola', async () => {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'otra-cuenta');
      const ctx = setup();
      ctx.subscription$.next(fakeSubscription());

      await refreshWith(ctx);

      expect(ctx.service.status()).toBe('off');
      ctx.http.verify();
    });

    it('al iniciar sesión lee el estado solo', async () => {
      const ctx = setup();

      ctx.auth.currentUser.set({ id: 'user-1' });
      TestBed.tick();

      const req = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/config`));
      req.flush({ enabled: true, publicKey: 'BPublica' });
      await vi.waitFor(() => expect(ctx.service.status()).toBe('off'));
    });
  });

  describe('activar', () => {
    it('pide el permiso con la clave de la API, guarda el dispositivo y queda activo', async () => {
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockResolvedValue(fakeSubscription());

      const done = ctx.service.enable();
      expect(ctx.service.busy()).toBe(true);
      const save = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`));
      expect(save.request.body).toEqual({
        endpoint: ENDPOINT,
        expirationTime: null,
        keys: { p256dh: 'clave', auth: 'secreto' },
      });
      save.flush(null);

      await expect(done).resolves.toBe('on');
      expect(ctx.swPush.requestSubscription).toHaveBeenCalledWith({ serverPublicKey: 'BPublica' });
      expect(localStorage.getItem(PUSH_OWNER_KEY)).toBe('user-1');
      expect(ctx.service.busy()).toBe(false);
    });

    it('si niega el permiso quedan bloqueados', async () => {
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockImplementation(() => {
        setPermission('denied');
        return Promise.reject(new Error('NotAllowedError'));
      });

      await expect(ctx.service.enable()).resolves.toBe('blocked');
    });

    it('si cierra la ventana del permiso sin elegir, siguen desactivados', async () => {
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockRejectedValue(new Error('AbortError'));

      await expect(ctx.service.enable()).resolves.toBe('off');
      expect(ctx.swPush.unsubscribe).not.toHaveBeenCalled();
    });

    it('con una suscripción vieja (otra clave VAPID) la borra y repite', async () => {
      setPermission('granted');
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription
        .mockRejectedValueOnce(new Error('InvalidStateError'))
        .mockResolvedValueOnce(fakeSubscription());

      const done = ctx.service.enable();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush(null);

      await expect(done).resolves.toBe('on');
      expect(ctx.swPush.unsubscribe).toHaveBeenCalledTimes(1);
      expect(ctx.swPush.requestSubscription).toHaveBeenCalledTimes(2);
    });

    it('si la API no guarda el dispositivo, siguen desactivados', async () => {
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockResolvedValue(fakeSubscription());

      const done = ctx.service.enable();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush('error', {
        status: 503,
        statusText: 'Unavailable',
      });

      await expect(done).resolves.toBe('off');
      expect(localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
    });

    it('sin configuración cargada no hace nada', async () => {
      const { service, swPush } = setup();

      await expect(service.enable()).resolves.toBe('unavailable');
      expect(swPush.requestSubscription).not.toHaveBeenCalled();
    });
  });

  describe('desactivar y cerrar sesión', () => {
    async function activeDevice() {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'user-1');
      const ctx = setup();
      ctx.subscription$.next(fakeSubscription());
      const done = ctx.service.refresh('user-1');
      ctx.http.expectOne(`${BASE}/config`).flush({ enabled: true, publicKey: 'BPublica' });
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush(null);
      await done;
      return ctx;
    }

    it('desactivar borra el dispositivo en la API y en el navegador', async () => {
      const ctx = await activeDevice();

      const done = ctx.service.disable();
      const req = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`));
      expect(req.request.method).toBe('DELETE');
      expect(req.request.body).toEqual({ endpoint: ENDPOINT });
      req.flush(null);
      await done;

      expect(ctx.swPush.unsubscribe).toHaveBeenCalled();
      expect(localStorage.getItem(PUSH_OWNER_KEY)).toBeNull();
      expect(ctx.service.status()).toBe('off');
    });

    it('al cerrar sesión la API olvida el dispositivo, pero queda quién lo activó', async () => {
      const ctx = await activeDevice();

      const done = ctx.service.forgetDevice();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush(null);
      await done;

      expect(ctx.swPush.unsubscribe).not.toHaveBeenCalled();
      expect(localStorage.getItem(PUSH_OWNER_KEY)).toBe('user-1');
      expect(ctx.service.status()).toBe('off');
    });

    it('cerrar sesión no se traba si la API falla', async () => {
      const ctx = await activeDevice();

      const done = ctx.service.forgetDevice();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush('x', {
        status: 500,
        statusText: 'Error',
      });

      await expect(done).resolves.toBeUndefined();
    });

    it('cerrar sesión sin avisos activos no llama a la API', async () => {
      const { service, http } = setup();

      await service.forgetDevice();

      http.verify();
    });

    it('desactivar sin suscripción en el navegador solo limpia el estado', async () => {
      const ctx = setup();
      await refreshWith(ctx);

      await ctx.service.disable();

      ctx.http.verify();
      expect(ctx.service.status()).toBe('off');
    });
  });

  it('el aviso de prueba devuelve a cuántos dispositivos llegó', async () => {
    const { service, http } = setup();

    const done = service.sendTest();
    http.expectOne({ method: 'POST', url: `${BASE}/test` }).flush({ delivered: 2 });

    await expect(done).resolves.toBe(2);
  });
});
