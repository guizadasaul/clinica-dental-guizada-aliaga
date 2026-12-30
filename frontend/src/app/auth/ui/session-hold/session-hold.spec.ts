import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { AuthService } from '../../application/auth.service';
import { HOLD_RETRY_MS, SessionHoldComponent } from './session-hold';

function setup(options: { user?: object; returnUrl?: string; saved?: boolean } = {}) {
  const auth = {
    authReady: Promise.resolve(),
    currentUser: signal<object | null>(options.user ?? null),
    unreachable: signal(!!options.user),
    waitForSync: vi.fn().mockResolvedValue(undefined),
    hasSavedSession: vi.fn().mockReturnValue(options.saved ?? true),
    canReachServer: vi.fn().mockResolvedValue(false),
    retrySync: vi.fn().mockResolvedValue(undefined),
  };
  TestBed.configureTestingModule({
    imports: [SessionHoldComponent],
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: auth },
      {
        provide: ActivatedRoute,
        useValue: {
          snapshot: {
            queryParamMap: convertToParamMap(
              options.returnUrl ? { returnUrl: options.returnUrl } : {},
            ),
          },
        },
      },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const fixture = TestBed.createComponent(SessionHoldComponent);
  const openFresh = vi
    .spyOn(fixture.componentInstance as unknown as { openFresh(url: string): void }, 'openFresh')
    .mockImplementation(() => undefined);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, root, auth, navigate, openFresh, settle };
}

describe('SessionHoldComponent (sin conexión)', () => {
  afterEach(() => vi.useRealTimers());

  it('dice que la sesión sigue abierta y no lleva a iniciarla de nuevo', async () => {
    const { root, navigate, settle } = setup();
    await settle();

    expect(root.textContent).toContain('No hay conexión');
    expect(root.textContent).toContain('Tu sesión sigue abierta');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('«Reintentar» sin conexión lo dice y deja volver a probar', async () => {
    const { root, openFresh, settle } = setup();
    root.querySelector('button')!.click();
    await settle();

    expect(root.querySelector('output')?.textContent).toContain('Todavía no hay conexión');
    expect(root.querySelector('button')!.disabled).toBe(false);
    expect(openFresh).not.toHaveBeenCalled();
  });

  it('al volver la señal abre la pantalla a la que iba', async () => {
    const { auth, openFresh, settle } = setup({ returnUrl: '/dashboard/citas' });
    auth.canReachServer.mockResolvedValue(true);

    globalThis.dispatchEvent(new Event('online'));
    await settle();

    expect(openFresh).toHaveBeenCalledWith('/dashboard/citas');
  });

  it('si Supabase abre la sesión por su cuenta, entra sola', async () => {
    const { auth, navigate, settle } = setup();
    auth.currentUser.set({ uid: 'auth-1' });
    await settle();

    expect(navigate).toHaveBeenCalledWith('/dashboard', { replaceUrl: true });
  });

  it('con la sesión abierta y la API caída, prueba cada tanto hasta que responde', async () => {
    vi.useFakeTimers();
    const { auth, navigate } = setup({ user: { uid: 'auth-1' } });
    await vi.advanceTimersByTimeAsync(HOLD_RETRY_MS);
    expect(auth.retrySync).toHaveBeenCalledTimes(1);
    expect(navigate).not.toHaveBeenCalled();

    auth.retrySync.mockImplementation(async () => auth.unreachable.set(false));
    await vi.advanceTimersByTimeAsync(HOLD_RETRY_MS);

    expect(navigate).toHaveBeenCalledWith('/dashboard', { replaceUrl: true });
  });

  it('si ya no hay sesión guardada, lleva al inicio de sesión sin perder a dónde iba', async () => {
    const { navigate, settle } = setup({ saved: false, returnUrl: '/dashboard/citas' });
    await settle();

    expect(String(navigate.mock.calls[0][0])).toBe('/auth/login?returnUrl=%2Fdashboard%2Fcitas');
  });
});
