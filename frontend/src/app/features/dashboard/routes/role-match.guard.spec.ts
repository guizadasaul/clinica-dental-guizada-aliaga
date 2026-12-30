import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router, UrlTree, type Route, type UrlSegment } from '@angular/router';
import { roleMatch } from './role-match.guard';
import { AuthService, type SessionState } from '../../../auth/application/auth.service';

function setup(role: string | null, state: SessionState = 'open') {
  const auth = {
    currentUser: signal<{ role: string | null } | null>(null),
    // El rol llega recién con el /auth/sync, que sessionState() espera.
    sessionState: vi.fn(async () => {
      auth.currentUser.set({ role });
      return state;
    }),
  };
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
  });
}

const run = (role: Parameters<typeof roleMatch>[0]) =>
  TestBed.runInInjectionContext(() => roleMatch(role)({} as Route, [] as UrlSegment[])) as Promise<boolean | UrlTree>;

describe('roleMatch', () => {
  it('deja pasar solo al rol pedido, cuando ya se sabe cuál es', async () => {
    setup('odontologist');

    expect(await run('odontologist')).toBe(true);
    expect(await run('patient')).toBe(false);
  });

  it.each([
    ['none', '/auth/login'],
    ['waiting', '/auth/sin-conexion'],
  ] as const)('con la sesión %s lleva a %s', async (state, path) => {
    setup(null, state);

    const result = await run('patient');

    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe(path);
  });
});
