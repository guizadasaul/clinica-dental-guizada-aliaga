import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { CallbackComponent } from './callback';
import { AuthService, type InviteConflict } from '../../application/auth.service';
import { RETURN_URL_KEY } from '../../../core/navigation/return-url';

async function setup(
  query: Record<string, string>,
  user: object | null,
  conflict: InviteConflict | null = null,
) {
  TestBed.configureTestingModule({
    imports: [CallbackComponent],
    providers: [
      provideRouter([]),
      {
        provide: AuthService,
        useValue: {
          authReady: Promise.resolve(),
          currentUser: signal(user),
          inviteConflict: signal(conflict),
        },
      },
      {
        provide: ActivatedRoute,
        useValue: { snapshot: { queryParamMap: convertToParamMap(query) } },
      },
    ],
  });
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  const navigateTo = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  const fixture = TestBed.createComponent(CallbackComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return { root: fixture.nativeElement as HTMLElement, navigate, navigateTo };
}

describe('CallbackComponent (vuelta del login con Google)', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('lleva a la pantalla que se quiso abrir antes de iniciar sesión', async () => {
    sessionStorage.setItem(RETURN_URL_KEY, '/dashboard/citas');

    const { navigate } = await setup({}, { uid: 'auth-1' });

    expect(navigate).toHaveBeenCalledWith('/dashboard/citas', { replaceUrl: true });
    expect(sessionStorage.getItem(RETURN_URL_KEY)).toBeNull();
  });

  it('si esa cuenta ya es de otra persona, vuelve al registro aunque haya quedado una sesión', async () => {
    const { navigate, navigateTo } = await setup(
      {},
      { uid: 'auth-1' },
      { token: 'tok-1', message: 'Esa cuenta ya es de otra persona' },
    );

    expect(navigateTo).toHaveBeenCalledWith(['/registro', 'tok-1'], { replaceUrl: true });
    expect(navigate).not.toHaveBeenCalled();
  });

  it('quien canceló Google durante su registro vuelve a él', async () => {
    localStorage.setItem('pendingInviteToken', 'tok-1');

    const { root } = await setup({ error: 'access_denied' }, null);

    expect(root.querySelector('a')?.getAttribute('href')).toBe('/registro/tok-1');
    expect(localStorage.getItem('pendingInviteToken')).toBeNull();
  });

  it('con sesión lleva al panel, reemplazando la URL del callback', async () => {
    const { navigate } = await setup({}, { uid: 'auth-1' });

    expect(navigate).toHaveBeenCalledWith('/dashboard', { replaceUrl: true });
  });

  it('sin sesión vuelve al login', async () => {
    const { navigate } = await setup({}, null);

    expect(navigate).toHaveBeenCalledWith('/auth/login', { replaceUrl: true });
  });

  it.each<Record<string, string>>([{ error: 'access_denied' }, { error_description: 'Cancelado' }])(
    'si Google devolvió un error (%o), lo muestra y no navega',
    async (query) => {
      const { root, navigate } = await setup(query, null);

      expect(root.textContent).toContain('No se pudo iniciar sesión con Google');
      expect(navigate).not.toHaveBeenCalled();
    },
  );
});
