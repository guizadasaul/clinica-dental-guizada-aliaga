import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router, UrlTree, type Route, type UrlSegment } from '@angular/router';
import { roleMatch } from './role-match.guard';
import { AuthService } from '../../../auth/application/auth.service';

function setup(user: { role: string | null } | null, roleAfterSync?: string) {
  const currentUser = signal(user);
  const auth = {
    authReady: Promise.resolve(),
    currentUser,
    waitForSync: vi.fn(async () => {
      if (roleAfterSync) {
        currentUser.set({ role: roleAfterSync });
      }
    }),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: AuthService, useValue: auth }] });
  return { auth };
}

const run = (role: Parameters<typeof roleMatch>[0]) =>
  TestBed.runInInjectionContext(() => roleMatch(role)({} as Route, [] as UrlSegment[])) as Promise<boolean | UrlTree>;

describe('roleMatch', () => {
  it('deja pasar solo al rol pedido', async () => {
    setup({ role: 'odontologist' });

    expect(await run('odontologist')).toBe(true);
    expect(await run('patient')).toBe(false);
  });

  it('sin sesión lleva al ingreso', async () => {
    setup(null);

    const result = await run('patient');

    expect(result).toBeInstanceOf(UrlTree);
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/auth/login');
  });

  it('espera a que termine el /auth/sync: el rol llega recién ahí', async () => {
    const { auth } = setup({ role: null }, 'admin');

    expect(await run('admin')).toBe(true);
    expect(auth.waitForSync).toHaveBeenCalled();
  });
});
