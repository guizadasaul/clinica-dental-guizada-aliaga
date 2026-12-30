import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { SwPush } from '@angular/service-worker';
import { BehaviorSubject, NEVER } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/application/auth.service';
import {
  PUSH_OWNER_KEY,
  PUSH_TIMEOUT_MS,
  PushNotificationsService,
} from './push-notifications.service';
import { PwaInstallService } from './pwa-install.service';

const BASE = `${environment.backendUrl}/notifications/push`;
const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

function fakeSubscription(endpoint = ENDPOINT): PushSubscription {
  return {
    endpoint,
    toJSON: () => ({ endpoint, expirationTime: null, keys: { p256dh: 'clave', auth: 'secreto' } }),
  } as unknown as PushSubscription;
}

interface SetupOptions {
  swEnabled?: boolean;
  /** iPhone en un navegador, sin instalar. */
  iosBrowser?: boolean;
  /** La app instalada en un iPhone. */
  iosApp?: boolean;
  user?: string | null;
}

function setup(options: SetupOptions = {}) {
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
        useValue: {
          isIos: (options.iosBrowser || options.iosApp) ?? false,
          needsManualInstall: signal(options.iosBrowser ?? false),
        },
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

/**
 * El permiso de este navegador. `answer` es lo que elige la persona en la
 * ventana del sistema; sin respuesta, la cierra sin elegir.
 */
function setPermission(
  permission: NotificationPermission,
  answer: NotificationPermission = permission,
) {
  const notification = {
    permission,
    requestPermission: vi.fn(async () => {
      notification.permission = answer;
      return answer;
    }),
  };
  vi.stubGlobal('Notification', notification);
  return notification;
}

/** Como el iPhone en un navegador o una app vieja: sin avisos en la página. */
function withoutPush(): void {
  vi.stubGlobal('PushManager', undefined);
  vi.stubGlobal('Notification', undefined);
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
    vi.stubGlobal('PushManager', class {});
    setPermission('default');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  describe('estado', () => {
    it('sin sesión: no hay nada que ofrecer y no consulta la API', async () => {
      const { service, http } = setup();

      await service.refresh(null);

      expect(service.status()).toBe('unavailable');
      http.verify();
    });

    // Safari, Chrome, Edge y Firefox del iPhone sí tienen service worker: lo
    // que les falta son los avisos. Mirar solo el primero los dejaba en «no
    // disponibles», sin decir que había que instalar la app.
    it.each([true, false])(
      'iPhone en un navegador (service worker: %s): hay que instalar',
      async (swEnabled) => {
        withoutPush();
        const { service, http } = setup({ swEnabled, iosBrowser: true });

        await service.refresh('user-1');

        expect(service.status()).toBe('needs-install');
        http.verify();
      },
    );

    it('la app instalada en un iPhone anterior a iOS 16.4: hay que actualizarlo', async () => {
      withoutPush();
      const { service } = setup({ iosApp: true });

      await service.refresh('user-1');

      expect(service.status()).toBe('needs-update');
    });

    it('un navegador con service worker pero sin avisos no ofrece nada', async () => {
      withoutPush();
      const { service, http } = setup();

      await service.refresh('user-1');

      expect(service.status()).toBe('unavailable');
      http.verify();
    });

    it('mientras responde la API dice que está comprobando, no que no hay avisos', async () => {
      const ctx = setup({ user: 'user-1' });

      expect(ctx.service.status()).toBe('checking');
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/config`))).flush({
        enabled: true,
        publicKey: 'BPublica',
      });

      await vi.waitFor(() => expect(ctx.service.status()).toBe('off'));
    });

    it('sin permiso todavía, no espera al service worker para ofrecerlos', async () => {
      const ctx = setup();
      ctx.swPush.subscription = NEVER as never;

      await refreshWith(ctx);

      expect(ctx.service.status()).toBe('off');
    });

    it('si el navegador no devuelve la suscripción, se pueden volver a activar', async () => {
      vi.useFakeTimers();
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'user-1');
      const ctx = setup();
      ctx.swPush.subscription = NEVER as never;

      const done = refreshWith(ctx);
      await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS);
      await done;

      expect(ctx.service.status()).toBe('off');
    });

    it('si la sesión se cierra mientras responde la API, no queda el estado de esa cuenta', async () => {
      const ctx = setup();
      const done = ctx.service.refresh('user-1');

      await ctx.service.refresh(null);
      ctx.http.expectOne(`${BASE}/config`).flush({ enabled: true, publicKey: 'BPublica' });
      await done;

      expect(ctx.service.status()).toBe('unavailable');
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

    it('si el teléfono perdió la suscripción pero el permiso sigue dado, los reactiva', async () => {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'user-1');
      const persist = vi.fn().mockResolvedValue(true);
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { storage: { persist } }));
      const ctx = setup();
      ctx.swPush.requestSubscription.mockResolvedValue(fakeSubscription());

      const done = ctx.service.refresh('user-1');
      ctx.http.expectOne(`${BASE}/config`).flush({ enabled: true, publicKey: 'BPublica' });
      const save = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`));
      save.flush(null);
      await done;

      expect(ctx.swPush.requestSubscription).toHaveBeenCalledWith({ serverPublicKey: 'BPublica' });
      expect(ctx.service.status()).toBe('on');
      // Y le pide al teléfono que no borre los datos de la app.
      expect(persist).toHaveBeenCalled();
    });

    it.each([
      ['user-1', 'granted', true],
      ['user-1', 'denied', false],
      ['otra-cuenta', 'granted', false],
    ] as const)('receivesHere: los activó %s, permiso %s → %s', (owner, permission, expected) => {
      setPermission(permission);
      localStorage.setItem(PUSH_OWNER_KEY, owner);
      const { service } = setup({ user: 'user-1' });

      expect(service.receivesHere()).toBe(expected);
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
    it('pide el permiso, se suscribe con la clave de la API, guarda el dispositivo y queda activo', async () => {
      const notification = setPermission('default', 'granted');
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockResolvedValue(fakeSubscription());

      const done = ctx.service.enable();
      // En el mismo toque: Safari y Firefox ignoran el pedido si llega después.
      expect(notification.requestPermission).toHaveBeenCalledTimes(1);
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
      expect(ctx.service.failure()).toBeNull();
    });

    it('si niega el permiso quedan bloqueados, sin mensaje de error', async () => {
      setPermission('default', 'denied');
      const ctx = setup();
      await refreshWith(ctx);

      await expect(ctx.service.enable()).resolves.toBe('blocked');
      expect(ctx.swPush.requestSubscription).not.toHaveBeenCalled();
      expect(ctx.service.failure()).toBeNull();
    });

    it('si cierra la ventana del permiso sin elegir, siguen desactivados, sin mensaje de error', async () => {
      const ctx = setup();
      await refreshWith(ctx);

      await expect(ctx.service.enable()).resolves.toBe('off');
      expect(ctx.swPush.requestSubscription).not.toHaveBeenCalled();
      expect(ctx.service.failure()).toBeNull();
    });

    it('si el navegador no termina de suscribirse, deja de esperar y lo dice', async () => {
      vi.useFakeTimers();
      setPermission('granted');
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockReturnValue(new Promise(() => undefined));

      const done = ctx.service.enable();
      await vi.advanceTimersByTimeAsync(PUSH_TIMEOUT_MS);

      await expect(done).resolves.toBe('off');
      expect(ctx.service.busy()).toBe(false);
      expect(ctx.service.failure()).toBe('enable');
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

    it('si la API no guarda el dispositivo, siguen desactivados y lo dice', async () => {
      setPermission('granted');
      const ctx = setup();
      await refreshWith(ctx);
      ctx.swPush.requestSubscription.mockResolvedValue(fakeSubscription());

      const done = ctx.service.enable();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush('error', {
        status: 503,
        statusText: 'Unavailable',
      });

      await expect(done).resolves.toBe('off');
      expect(ctx.service.failure()).toBe('enable');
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

    it('si la API no lo borra, siguen activos y lo dice', async () => {
      const ctx = await activeDevice();

      const done = ctx.service.disable();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush('error', {
        status: 503,
        statusText: 'Unavailable',
      });
      await done;

      expect(ctx.service.status()).toBe('on');
      expect(ctx.service.failure()).toBe('disable');
      expect(ctx.swPush.unsubscribe).not.toHaveBeenCalled();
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

    // Antes miraba el estado en pantalla: si se salía sin que terminara de
    // cargar, el teléfono seguía recibiendo los avisos de esa cuenta.
    it('al cerrar sesión lo olvida aunque el estado todavía no haya cargado', async () => {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'user-1');
      const ctx = setup();
      ctx.subscription$.next(fakeSubscription());

      const done = ctx.service.forgetDevice();
      const req = await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`));
      expect(req.request.method).toBe('DELETE');
      req.flush(null);
      await done;
    });

    it('los avisos de otra cuenta en este dispositivo no se tocan', async () => {
      setPermission('granted');
      localStorage.setItem(PUSH_OWNER_KEY, 'otra-cuenta');
      const ctx = setup({ user: 'user-1' });
      ctx.http.match(() => true);

      await ctx.service.forgetDevice();

      expect(ctx.swPush.unsubscribe).not.toHaveBeenCalled();
      ctx.http.verify();
    });

    it('cerrar sesión no se traba si la API falla: los borra del teléfono', async () => {
      const ctx = await activeDevice();

      const done = ctx.service.forgetDevice();
      (await vi.waitFor(() => ctx.http.expectOne(`${BASE}/subscriptions`))).flush('x', {
        status: 500,
        statusText: 'Error',
      });

      await expect(done).resolves.toBeUndefined();
      expect(ctx.swPush.unsubscribe).toHaveBeenCalled();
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
