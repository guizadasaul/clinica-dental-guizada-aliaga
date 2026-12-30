import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService, PENDING_INVITE_KEY } from './auth.service';
import { AUTH_STORAGE_KEY, SUPABASE_CLIENT } from '../../core/supabase/supabase.client';
import { BEFORE_LOGOUT } from './before-logout.token';

type AuthChangeCallback = (event: string, session: { user: { id: string } } | null) => void;

interface FakeSession {
  user: { id: string };
}

interface SignOutOptions {
  scope?: string;
}

function createFakeSupabaseClient() {
  let callback: AuthChangeCallback = () => {};
  let currentSession: FakeSession | null = null;
  const signOutCalls: Array<SignOutOptions | undefined> = [];
  return {
    client: {
      auth: {
        onAuthStateChange: (cb: AuthChangeCallback) => {
          callback = cb;
          return { data: { subscription: { unsubscribe: () => {} } } };
        },
        getSession: async () => ({ data: { session: currentSession } }),
        updateUser: async (_attrs: { password: string }) => ({ error: null }),
        signOut: async (options?: SignOutOptions) => {
          signOutCalls.push(options);
          currentSession = null;
          return { error: null };
        },
      },
    },
    fireEvent: (event: string, session: FakeSession | null) => {
      currentSession = session;
      callback(event, session);
    },
    signOutCalls,
  };
}

const BACKEND_USER = {
  id: 'u-1',
  authUserId: 'user-1',
  email: 'paciente@example.com',
  role: 'odontologist' as const,
  displayName: 'Sistema Amigos',
  phone: null,
  photoUrl: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

describe('AuthService', () => {
  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
  });

  function setup(beforeLogout: Array<() => Promise<void>> = []) {
    const fakeSupabase = createFakeSupabaseClient();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: SUPABASE_CLIENT, useValue: fakeSupabase.client },
        ...beforeLogout.map((task) => ({ provide: BEFORE_LOGOUT, multi: true, useValue: task })),
      ],
    });
    const service = TestBed.inject(AuthService);
    const httpMock = TestBed.inject(HttpTestingController);
    return { service, httpMock, fakeSupabase };
  }

  it('waits for the in-flight sync before resolving authReady, even when Supabase fires duplicate auth events for the same login', async () => {
    // Reproduce lo visto en producción (CLI-23): Supabase dispara varios
    // eventos (SIGNED_IN, INITIAL_SESSION, SIGNED_IN) para un mismo login,
    // separados por microtareas — no uno solo. El segundo evento ve
    // syncedUserId ya seteado por el primero (síncronamente) y, sin el fix,
    // resolvía authReady de una sin esperar a que /auth/sync siquiera
    // arrancara, dejando currentUser().role en null para cualquier guard que
    // corriera justo después.
    vi.useFakeTimers();
    const { service, httpMock, fakeSupabase } = setup();
    const session: FakeSession = { user: { id: 'user-1' } };

    fakeSupabase.fireEvent('SIGNED_IN', session);
    fakeSupabase.fireEvent('INITIAL_SESSION', session);
    fakeSupabase.fireEvent('SIGNED_IN', session);

    let ready = false;
    void service.authReady.then(() => {
      ready = true;
    });

    // Deja correr el setTimeout(0) que dispara syncWithBackend, pero el
    // POST /auth/sync todavía no respondió.
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toBe(false);
    expect(service.currentUser()?.role).toBeNull();

    const req = httpMock.expectOne((r) => r.url.endsWith('/auth/sync'));
    req.flush(BACKEND_USER);
    await vi.advanceTimersByTimeAsync(0);

    expect(ready).toBe(true);
    expect(service.currentUser()?.role).toBe('odontologist');

    httpMock.verify();
  });

  // CLI-184: un paciente eliminado no queda con la sesión abierta.
  it('cierra la sesión sin reintentar si el sync responde 403 (cuenta dada de baja)', async () => {
    vi.useFakeTimers();
    const { service, httpMock, fakeSupabase } = setup();

    fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
    await vi.advanceTimersByTimeAsync(0);
    httpMock
      .expectOne((r) => r.url.endsWith('/auth/sync'))
      .flush({ message: 'Tu cuenta fue dada de baja.' }, { status: 403, statusText: 'Forbidden' });
    await vi.advanceTimersByTimeAsync(0);

    expect(fakeSupabase.signOutCalls).toHaveLength(1);
    expect(service.currentUser()).toBeNull();
    httpMock.expectNone((r) => r.url.endsWith('/auth/me'));
    httpMock.verify();
  });

  it('does not re-fire /auth/sync for a duplicate event of a user already fully synced', async () => {
    vi.useFakeTimers();
    const { service, httpMock, fakeSupabase } = setup();
    const session: FakeSession = { user: { id: 'user-1' } };

    fakeSupabase.fireEvent('SIGNED_IN', session);
    await vi.advanceTimersByTimeAsync(0);
    httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
    await vi.advanceTimersByTimeAsync(0);
    await service.authReady;

    expect(service.currentUser()?.role).toBe('odontologist');

    // Un evento tardío (ej. TOKEN_REFRESHED) para el mismo usuario no debe
    // pisar el role ya sincronizado ni disparar un segundo /auth/sync.
    fakeSupabase.fireEvent('TOKEN_REFRESHED', session);
    await vi.advanceTimersByTimeAsync(0);

    expect(service.currentUser()?.role).toBe('odontologist');
    httpMock.verify();
  });

  it('setDisplayName cambia solo el nombre del usuario en sesión, y sin sesión no hace nada', async () => {
    vi.useFakeTimers();
    const { service, httpMock, fakeSupabase } = setup();

    service.setDisplayName('Dra. Nadie');
    expect(service.currentUser()).toBeNull();

    fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
    await vi.advanceTimersByTimeAsync(0);
    httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
    await vi.advanceTimersByTimeAsync(0);
    expect(service.currentUser()?.displayName).toBe('Sistema Amigos');

    service.setDisplayName('Dra. Ana Pérez');

    expect(service.currentUser()).toMatchObject({
      id: 'u-1',
      role: 'odontologist',
      email: 'paciente@example.com',
      displayName: 'Dra. Ana Pérez',
    });
    httpMock.verify();
  });

  describe('sesión guardada y conexión', () => {
    const saved = (userId = 'user-1') =>
      localStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({ refresh_token: 'r', user: { id: userId } }),
      );

    async function signedIn() {
      vi.useFakeTimers();
      const context = setup();
      saved();
      context.fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(0);
      const sync = context.httpMock.expectOne((r) => r.url.endsWith('/auth/sync'));
      return { ...context, sync };
    }

    it('open: hay sesión y la API dijo quién es', async () => {
      const { service, sync } = await signedIn();
      sync.flush(BACKEND_USER);

      await expect(service.sessionState()).resolves.toBe('open');
    });

    it('none: no hay sesión', async () => {
      const { service, fakeSupabase } = setup();
      fakeSupabase.fireEvent('INITIAL_SESSION', null);

      await expect(service.sessionState()).resolves.toBe('none');
    });

    it('waiting: Supabase no pudo renovarla sin señal, pero sigue guardada', async () => {
      const { service, fakeSupabase } = setup();
      saved();
      fakeSupabase.fireEvent('INITIAL_SESSION', null);

      await expect(service.sessionState()).resolves.toBe('waiting');
    });

    it('waiting: con mala señal no deja la pantalla en blanco hasta que Supabase se rinda', async () => {
      vi.useFakeTimers();
      const { service } = setup();
      saved();

      const state = service.sessionState();
      await vi.advanceTimersByTimeAsync(8_000);

      await expect(state).resolves.toBe('waiting');
    });

    it('waiting: la sesión abrió pero la API no responde; al volver, reintenta y entra', async () => {
      const { service, httpMock, sync } = await signedIn();
      sync.error(new ProgressEvent('error'));
      await vi.advanceTimersByTimeAsync(0);
      httpMock.expectOne((r) => r.url.endsWith('/auth/me')).error(new ProgressEvent('error'));

      await expect(service.sessionState()).resolves.toBe('waiting');
      expect(service.unreachable()).toBe(true);

      const retry = service.retrySync();
      httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
      await retry;
      await expect(service.sessionState()).resolves.toBe('open');
    });

    it('un tropiezo del servidor al sincronizar no deja afuera a quien ya tiene cuenta', async () => {
      const { service, httpMock, sync } = await signedIn();
      sync.flush('x', { status: 503, statusText: 'Unavailable' });
      await vi.advanceTimersByTimeAsync(0);
      httpMock.expectOne((r) => r.url.endsWith('/auth/me')).flush(BACKEND_USER);

      await expect(service.sessionState()).resolves.toBe('open');
      expect(service.currentUser()?.role).toBe('odontologist');
    });

    it('un pedido colgado cuenta como sin conexión', async () => {
      const { service, httpMock } = await signedIn();
      await vi.advanceTimersByTimeAsync(10_000);
      httpMock.expectOne((r) => r.url.endsWith('/auth/me'));
      await vi.advanceTimersByTimeAsync(10_000);

      expect(service.unreachable()).toBe(true);
    });

    it('una sesión de recuperación de contraseña no es una sesión abierta', () => {
      const { service, fakeSupabase } = setup();
      saved();
      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });

      expect(service.hasSavedSession()).toBe(false);
    });

    it('algo ilegible en el almacenamiento no rompe nada', () => {
      const { service } = setup();
      localStorage.setItem(AUTH_STORAGE_KEY, '{');

      expect(service.hasSavedSession()).toBe(false);
    });

    it.each([
      [200, true],
      [503, false],
    ])('canReachServer con un %i: %s', async (status, reached) => {
      const { service, httpMock } = setup();
      const answer = service.canReachServer();
      httpMock
        .expectOne((r) => r.url.endsWith('/health'))
        .flush({ status: 'x' }, { status, statusText: 'x' });

      await expect(answer).resolves.toBe(reached);
    });
  });

  describe('registro con Google', () => {
    async function backFromGoogle() {
      vi.useFakeTimers();
      localStorage.setItem(PENDING_INVITE_KEY, 'tok-1');
      const context = setup();
      context.fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(0);
      const sync = context.httpMock.expectOne((r) => r.url.endsWith('/auth/sync'));
      expect(sync.request.body).toEqual({ inviteToken: 'tok-1' });
      return { ...context, sync };
    }
    const conflict = { message: 'Esa cuenta ya es de otra persona de la clínica.' };

    it('manda el link y lo olvida cuando quedó unido', async () => {
      const { service, sync } = await backFromGoogle();
      sync.flush(BACKEND_USER);
      await service.waitForSync();

      expect(localStorage.getItem(PENDING_INVITE_KEY)).toBeNull();
      expect(service.inviteConflict()).toBeNull();
    });

    it('si se cortó la señal, guarda el link para el próximo intento', async () => {
      const { httpMock, sync } = await backFromGoogle();
      sync.error(new ProgressEvent('error'));
      await vi.advanceTimersByTimeAsync(0);
      httpMock.expectOne((r) => r.url.endsWith('/auth/me')).error(new ProgressEvent('error'));
      await vi.advanceTimersByTimeAsync(0);

      expect(localStorage.getItem(PENDING_INVITE_KEY)).toBe('tok-1');
    });

    it('la cuenta es de otra persona: guarda el motivo y esa persona sigue en su sesión', async () => {
      const { service, httpMock, fakeSupabase, sync } = await backFromGoogle();
      sync.flush(conflict, { status: 409, statusText: 'Conflict' });
      await vi.advanceTimersByTimeAsync(0);
      const again = httpMock.expectOne((r) => r.url.endsWith('/auth/sync'));
      expect(again.request.body).toEqual({});
      again.flush(BACKEND_USER);
      await service.waitForSync();

      expect(service.inviteConflict()).toEqual({ token: 'tok-1', message: conflict.message });
      expect(service.currentUser()?.role).toBe('odontologist');
      expect(localStorage.getItem(PENDING_INVITE_KEY)).toBeNull();
      expect(fakeSupabase.signOutCalls).toHaveLength(0);
    });

    it('y si esa cuenta no es de nadie aquí, no deja una sesión a medias', async () => {
      const { service, httpMock, fakeSupabase, sync } = await backFromGoogle();
      sync.flush({}, { status: 409, statusText: 'Conflict' });
      await vi.advanceTimersByTimeAsync(0);
      httpMock
        .expectOne((r) => r.url.endsWith('/auth/sync'))
        .flush({}, { status: 404, statusText: 'Not Found' });
      await service.waitForSync();
      await vi.advanceTimersByTimeAsync(0);

      expect(service.inviteConflict()?.token).toBe('tok-1');
      expect(service.currentUser()).toBeNull();
      expect(fakeSupabase.signOutCalls).toEqual([{ scope: 'local' }]);
    });

    it('con un link, Google siempre pregunta con qué cuenta', async () => {
      const { service, fakeSupabase } = setup();
      const signInWithOAuth = vi.fn().mockResolvedValue({ error: null });
      Object.assign(fakeSupabase.client.auth, { signInWithOAuth });

      await service.loginWithGoogle('tok-1');
      expect(signInWithOAuth.mock.calls[0][0].options.queryParams).toEqual({
        prompt: 'select_account',
      });

      await service.loginWithGoogle();
      expect(signInWithOAuth.mock.calls[1][0].options.queryParams).toBeUndefined();
    });
  });

  it('un inicio de sesión rechazado trae el código de Supabase', async () => {
    const { service, fakeSupabase } = setup();
    Object.assign(fakeSupabase.client.auth, {
      signInWithPassword: async () => ({
        error: { code: 'email_not_confirmed', message: 'Email not confirmed' },
      }),
    });

    await expect(service.loginWithPassword('ana@example.com', 'x')).rejects.toMatchObject({
      code: 'email_not_confirmed',
    });
  });

  describe('teléfono y guía de primeros pasos', () => {
    interface SupabaseUserStub {
      id: string;
      email?: string;
      phone?: string;
    }

    async function signedIn(backend: Partial<typeof BACKEND_USER> & Record<string, unknown> = {}, user: SupabaseUserStub = { id: 'user-1' }) {
      vi.useFakeTimers();
      const context = setup();
      context.fakeSupabase.fireEvent('SIGNED_IN', { user });
      await vi.advanceTimersByTimeAsync(0);
      context.httpMock
        .expectOne((r) => r.url.endsWith('/auth/sync'))
        .flush({ ...BACKEND_USER, phoneShared: false, guideSeenAt: null, ...backend });
      await vi.advanceTimersByTimeAsync(0);
      return context;
    }

    it('toma del backend su teléfono, si está repetido y si ya vio la guía', async () => {
      const { service } = await signedIn({ phone: '+59171234567', phoneShared: true } as never);

      expect(service.currentUser()).toMatchObject({ phone: '+59171234567', phoneShared: true, guideSeenAt: null });
    });

    it('si entra con su teléfono lo sabe; con correo, no aunque tenga uno', async () => {
      const byPhone = await signedIn({}, { id: 'user-1', email: '', phone: '59171234567' });
      expect(byPhone.service.currentUser()?.loginPhone).toBe('+59171234567');
      TestBed.resetTestingModule();

      const byEmail = await signedIn({}, { id: 'user-1', email: 'ana@correo.com', phone: '59171234567' });
      expect(byEmail.service.currentUser()?.loginPhone).toBeNull();
    });

    it('setPhone: un número nuevo ya no está repetido; el mismo sigue como estaba', async () => {
      const { service } = await signedIn({ phone: '+59171234567', phoneShared: true } as never);

      service.setPhone('+59171234567');
      expect(service.currentUser()?.phoneShared).toBe(true);

      service.setPhone('+59170000001');
      expect(service.currentUser()).toMatchObject({ phone: '+59170000001', phoneShared: false });
    });

    it('markGuideSeen lo anota una sola vez, aunque la API falle', async () => {
      const { service, httpMock } = await signedIn();

      const marked = service.markGuideSeen();
      expect(service.currentUser()?.guideSeenAt).not.toBeNull();
      httpMock
        .expectOne((r) => r.url.endsWith('/auth/me/guide-seen'))
        .flush(null, { status: 503, statusText: 'Service Unavailable' });
      await expect(marked).resolves.toBeUndefined();

      await service.markGuideSeen();
      httpMock.verify();
    });

    it('sin sesión no hay nada que anotar', async () => {
      const { service, httpMock } = setup();

      service.setPhone('+59170000001');
      await service.markGuideSeen();

      expect(service.currentUser()).toBeNull();
      httpMock.verify();
    });
  });

  it('waitForSync waits for a fresh login even after authReady already resolved at app boot', async () => {
    // authReady resuelve UNA vez, al arrancar la app — para una pantalla que
    // ya estaba abierta (login/registro/invitación) y recién ahora dispara
    // un login, authReady ya está resuelta desde hace rato y awaitearla no
    // espera nada. Un código que navega a una ruta gateada por ficha justo
    // después de loguearse necesita esperar el sync de ESTE login puntual —
    // para eso existe waitForSync, no authReady.
    vi.useFakeTimers();
    const { service, httpMock, fakeSupabase } = setup();

    // Arranque de la app sin sesión: authReady resuelve casi de inmediato.
    fakeSupabase.fireEvent('INITIAL_SESSION', null);
    await service.authReady;

    // Recién ahora el usuario se loguea, dentro de la misma app ya corriendo.
    fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-2' } });

    let syncSettled = false;
    void service.waitForSync().then(() => {
      syncSettled = true;
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(syncSettled).toBe(false);
    expect(service.currentUser()?.role).toBeNull();

    httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
    await vi.advanceTimersByTimeAsync(0);

    expect(syncSettled).toBe(true);
    expect(service.currentUser()?.role).toBe('odontologist');
    httpMock.verify();
  });

  it('registerWithPhone manda el token de invitación junto con el teléfono y la contraseña, sin iniciar sesión', async () => {
    const { service, httpMock, fakeSupabase } = setup();
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null });
    Object.assign(fakeSupabase.client.auth, { signInWithPassword });

    const done = service.registerWithPhone('+59170011122', 'una-clave-segura', 'tok-1');
    const req = httpMock.expectOne((r) => r.url.endsWith('/auth/register/phone'));
    expect(req.request.body).toEqual({
      phone: '+59170011122',
      password: 'una-clave-segura',
      inviteToken: 'tok-1',
    });
    req.flush(null);
    await done;

    // CLI-241: el login lo hace quien llama, para no perder la invitación si falla.
    expect(signInWithPassword).not.toHaveBeenCalled();
  });

  it('registerWithEmail crea la cuenta en el backend con la invitación (CLI-242)', async () => {
    const { service, httpMock } = setup();

    const done = service.registerWithEmail('carla@example.com', 'una-clave-segura', 'tok-1');
    const req = httpMock.expectOne((r) => r.url.endsWith('/auth/register/email'));
    expect(req.request.body).toEqual({
      email: 'carla@example.com',
      password: 'una-clave-segura',
      inviteToken: 'tok-1',
    });
    req.flush(null);
    await done;
  });

  it('resendEmailConfirmation pide el reenvío al backend', async () => {
    const { service, httpMock } = setup();

    const done = service.resendEmailConfirmation('carla@example.com');
    const req = httpMock.expectOne((r) => r.url.endsWith('/auth/register/email/resend'));
    expect(req.request.body).toEqual({ email: 'carla@example.com' });
    req.flush(null);
    await done;
  });

  it('confirmEmail verifica el token_hash del link, sin PKCE (sirve en cualquier navegador)', async () => {
    const { service, fakeSupabase } = setup();
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    Object.assign(fakeSupabase.client.auth, { verifyOtp });

    await service.confirmEmail('hash-1');

    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'hash-1', type: 'signup' });
  });

  it('confirmEmail traduce el error de un link vencido o usado', async () => {
    const { service, fakeSupabase } = setup();
    const verifyOtp = vi.fn().mockResolvedValue({
      error: { code: 'otp_expired', message: 'Email link is invalid or has expired' },
    });
    Object.assign(fakeSupabase.client.auth, { verifyOtp });

    await expect(service.confirmEmail('hash-1')).rejects.toThrow();
  });

  it('requestPasswordReset pide el link al backend (CLI-243)', async () => {
    const { service, httpMock } = setup();

    const done = service.requestPasswordReset('carla@example.com');
    const req = httpMock.expectOne((r) => r.url.endsWith('/auth/password/recover'));
    expect(req.request.body).toEqual({ email: 'carla@example.com' });
    req.flush(null);
    await done;
  });

  it('verifyRecoveryLink abre la sesión de recuperación con el token_hash (CLI-243)', async () => {
    const { service, fakeSupabase } = setup();
    const verifyOtp = vi.fn().mockResolvedValue({ error: null });
    Object.assign(fakeSupabase.client.auth, { verifyOtp });

    await service.verifyRecoveryLink('hash-r');

    expect(verifyOtp).toHaveBeenCalledWith({ token_hash: 'hash-r', type: 'recovery' });
  });

  describe('recuperación de contraseña (CLI-42)', () => {
    it('PASSWORD_RECOVERY marca la sesión como pendiente y hasRecoverySession() la reconoce', async () => {
      const { service, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;

      expect(await service.hasRecoverySession()).toBe(true);
      expect(service.currentUser()).toBeNull();
    });

    it('recargar la página no promueve una sesión de recuperación sin terminar a login real', async () => {
      // Reproduce el bug de CLI-42: Supabase restaura la sesión persistida en
      // localStorage tras un reload y dispara INITIAL_SESSION en vez de
      // PASSWORD_RECOVERY — sin el marcador, esto promovía a currentUser sin
      // que el usuario hubiera definido una contraseña nueva.
      const { service, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;

      fakeSupabase.fireEvent('INITIAL_SESSION', { user: { id: 'user-1' } });

      expect(service.currentUser()).toBeNull();
    });

    // CLI-243: Supabase también emite SIGNED_IN al restaurar la sesión
    // guardada en una recarga; verificado en vivo, eso dejaba entrar al
    // portal con el link de recuperación sin cambiar la contraseña.
    it('un SIGNED_IN de una sesión restaurada NO promueve la sesión de recuperación', async () => {
      const { service, httpMock, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;
      fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(service.currentUser()).toBeNull();
      httpMock.expectNone((r) => r.url.endsWith('/auth/sync'));
      expect(await service.hasRecoverySession()).toBe(true);
    });

    it('un login explícito deja atrás la recuperación y sí entra', async () => {
      vi.useFakeTimers();
      const { service, httpMock, fakeSupabase } = setup();
      const signInWithPassword = vi.fn().mockImplementation(() => {
        fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
        return Promise.resolve({ error: null });
      });
      Object.assign(fakeSupabase.client.auth, { signInWithPassword });

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;
      await service.loginWithPassword('a@b.com', 'una-clave-segura');
      await vi.advanceTimersByTimeAsync(0);
      httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
      await vi.advanceTimersByTimeAsync(0);

      expect(service.currentUser()?.role).toBe('odontologist');
      expect(await service.hasRecoverySession()).toBe(false);
      httpMock.verify();
    });

    it('updatePassword() exitoso limpia el marcador de recuperación', async () => {
      const { service, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;
      expect(await service.hasRecoverySession()).toBe(true);

      await service.updatePassword('una-contraseña-larga');

      expect(await service.hasRecoverySession()).toBe(false);
    });

    it('logout() limpia el marcador y cierra la sesión solo en este dispositivo', async () => {
      const { service, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;

      await service.logout();

      expect(await service.hasRecoverySession()).toBe(false);
      expect(fakeSupabase.signOutCalls.at(-1)).toEqual({ scope: 'local' });
    });

    it('logoutEverywhere() la cierra en todos los dispositivos (cambio de contraseña)', async () => {
      const { service, fakeSupabase } = setup();

      await service.logoutEverywhere();

      expect(fakeSupabase.signOutCalls.at(-1)).toEqual({ scope: 'global' });
    });

    it('sin conexión, cerrar sesión igual borra la sesión guardada en el teléfono', async () => {
      const { service, fakeSupabase } = setup();
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ refresh_token: 'r' }));
      fakeSupabase.client.auth.signOut = (async () => ({ error: new Error('sin red') })) as never;

      await service.logout();

      expect(localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull();
      expect(service.hasSavedSession()).toBe(false);
    });

    it('antes de cerrar sesión corre las tareas previas (con el token todavía válido)', async () => {
      const order: string[] = [];
      const { service, fakeSupabase } = setup([
        async () => {
          order.push('avisos');
        },
      ]);
      const signOut = fakeSupabase.client.auth.signOut;
      fakeSupabase.client.auth.signOut = async (options?: SignOutOptions) => {
        order.push('signOut');
        return signOut(options);
      };

      await service.logout();

      expect(order).toEqual(['avisos', 'signOut']);
    });

    it('si una tarea previa falla, la sesión se cierra igual', async () => {
      const { service, fakeSupabase } = setup([() => Promise.reject(new Error('sin red'))]);

      await service.logout();

      expect(fakeSupabase.signOutCalls.at(-1)).toEqual({ scope: 'local' });
    });

    it('un marcador de más de una hora se considera vencido y se ignora', async () => {
      const { service, fakeSupabase } = setup();

      fakeSupabase.fireEvent('PASSWORD_RECOVERY', { user: { id: 'user-1' } });
      await service.authReady;

      const raw = JSON.parse(localStorage.getItem('cga-recovery-pending')!) as {
        userId: string;
        setAt: number;
      };
      localStorage.setItem(
        'cga-recovery-pending',
        JSON.stringify({ ...raw, setAt: raw.setAt - 61 * 60 * 1000 }),
      );

      expect(await service.hasRecoverySession()).toBe(false);
    });

    it('hasRecoverySession() da false para un usuario ya logueado que navega directo a reset-password', async () => {
      vi.useFakeTimers();
      const { service, httpMock, fakeSupabase } = setup();

      fakeSupabase.fireEvent('SIGNED_IN', { user: { id: 'user-1' } });
      await vi.advanceTimersByTimeAsync(0);
      httpMock.expectOne((r) => r.url.endsWith('/auth/sync')).flush(BACKEND_USER);
      await vi.advanceTimersByTimeAsync(0);
      await service.authReady;

      expect(await service.hasRecoverySession()).toBe(false);
      httpMock.verify();
    });
  });
});
