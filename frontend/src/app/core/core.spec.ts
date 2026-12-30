import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, UrlTree, provideRouter } from '@angular/router';
import { authGuard } from './guards/auth.guard';
import { authInterceptor } from './interceptors/auth.interceptor';
import { errorInterceptor } from './interceptors/error.interceptor';
import { AuthService, type SessionState } from '../auth/application/auth.service';
import { SUPABASE_CLIENT } from './supabase/supabase.client';

describe('authGuard', () => {
  async function run(state: SessionState, url: string): Promise<string | boolean> {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { sessionState: () => Promise.resolve(state) } },
      ],
    });
    const result = await (TestBed.runInInjectionContext(() =>
      authGuard({} as never, { url } as never),
    ) as Promise<boolean | UrlTree>);
    return typeof result === 'boolean' ? result : TestBed.inject(Router).serializeUrl(result);
  }

  it('deja pasar a un usuario con sesión', async () => {
    await expect(run('open', '/dashboard')).resolves.toBe(true);
  });

  it('sin sesión redirige al login', async () => {
    await expect(run('none', '/dashboard')).resolves.toBe('/auth/login');
  });

  it('sin sesión, el login recuerda la pantalla que se quiso abrir', async () => {
    await expect(run('none', '/dashboard/citas')).resolves.toBe(
      '/auth/login?returnUrl=%2Fdashboard%2Fcitas',
    );
  });

  it('con la sesión guardada pero sin conexión, espera en vez de pedir que inicie sesión', async () => {
    await expect(run('waiting', '/dashboard/agenda?fecha=2026-12-30')).resolves.toBe(
      '/auth/sin-conexion?returnUrl=%2Fdashboard%2Fagenda%3Ffecha%3D2026-12-30',
    );
  });
});

describe('interceptores HTTP', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let getSession: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.spyOn>;
  let hasSavedSession: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    getSession = vi.fn().mockResolvedValue({ data: { session: { access_token: 'jwt-123' } } });
    hasSavedSession = vi.fn().mockReturnValue(true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { hasSavedSession } },
        provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
        provideHttpClientTesting(),
        { provide: SUPABASE_CLIENT, useValue: { auth: { getSession } } },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  });

  afterEach(() => backend.verify());

  async function request(url: string) {
    const result = new Promise<unknown>((resolve) =>
      http.get(url).subscribe({ next: resolve, error: resolve }),
    );
    await Promise.resolve();
    await Promise.resolve();
    return { req: backend.expectOne(url), result };
  }

  it('manda el token de Supabase solo a nuestro backend', async () => {
    const { req } = await request('http://localhost:2999/patients');

    expect(req.request.headers.get('Authorization')).toBe('Bearer jwt-123');
    req.flush([]);
  });

  it('sin sesión manda el request sin token', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const { req } = await request('http://localhost:2999/patients');

    expect(req.request.headers.has('Authorization')).toBe(false);
    req.flush([]);
  });

  it('a otros dominios no les manda el token (ni consulta la sesión)', () => {
    http.get('https://api.externa.com/datos').subscribe();
    const req = backend.expectOne('https://api.externa.com/datos');

    expect(req.request.headers.has('Authorization')).toBe(false);
    expect(getSession).not.toHaveBeenCalled();
    req.flush({});
  });

  it('un 401 lleva al login y propaga el error', async () => {
    const { req, result } = await request('http://localhost:2999/patients');

    req.flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(String(navigate.mock.calls[0][0])).toBe('/auth/login');
    expect(await result).toMatchObject({ status: 401 });
  });

  it('un 401 a un pedido que salió sin token, con la sesión guardada: es falta de señal', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    const { req } = await request('http://localhost:2999/patients');

    req.flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(String(navigate.mock.calls[0][0])).toBe('/auth/sin-conexion');
  });

  it('un 401 sin token y sin sesión guardada lleva al login', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    hasSavedSession.mockReturnValue(false);
    const { req } = await request('http://localhost:2999/patients');

    req.flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(String(navigate.mock.calls[0][0])).toBe('/auth/login');
  });

  it('un 401 estando ya en el login no navega de nuevo', async () => {
    vi.spyOn(TestBed.inject(Router), 'url', 'get').mockReturnValue('/auth/login?returnUrl=x');
    const { req } = await request('http://localhost:2999/patients');

    req.flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('otros errores solo se propagan', async () => {
    const { req, result } = await request('http://localhost:2999/patients');

    req.flush({}, { status: 500, statusText: 'Error' });

    expect(navigate).not.toHaveBeenCalled();
    expect(await result).toMatchObject({ status: 500 });
  });
});
