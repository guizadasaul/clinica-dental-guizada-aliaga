import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, type ActivatedRouteSnapshot, type RouterStateSnapshot } from '@angular/router';
import { AuthService } from '../../auth/application/auth.service';
import { doctorRoutes } from '../dashboard/routes/doctor.routes';
import { patientRoutes } from '../dashboard/routes/patient.routes';
import { adminRoutes } from '../dashboard/routes/admin.routes';
import { GUIDE_TOPICS } from './guide-topics';
import { GUIDE_PATH } from './guide.model';
import { guideGuard } from './guide.guard';

function run(guideSeenAt: string | null | undefined) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { currentUser: signal({ role: 'patient', guideSeenAt }) } },
    ],
  });
  const result = TestBed.runInInjectionContext(() =>
    guideGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot),
  );
  return typeof result === 'boolean' ? result : TestBed.inject(Router).serializeUrl(result as never);
}

describe('guideGuard', () => {
  it('la primera vez lleva de Inicio a la guía', () => {
    expect(run(null)).toBe(GUIDE_PATH);
  });

  it('después no, y si la API no lo dice, tampoco', () => {
    expect(run('2026-12-24T10:00:00.000Z')).toBe(true);
    TestBed.resetTestingModule();
    expect(run(undefined)).toBe(true);
  });

  it('va solo en Inicio: un enlace directo a una cita o a un pago no se interrumpe', () => {
    for (const routes of [doctorRoutes, patientRoutes]) {
      expect(routes.filter((r) => r.canActivate?.includes(guideGuard)).map((r) => r.path)).toEqual(['']);
      expect(routes.some((r) => r.path === 'guia')).toBe(true);
    }
  });

  it('el administrador no tiene guía', () => {
    expect(adminRoutes.some((r) => r.path === 'guia' || r.canActivate?.includes(guideGuard))).toBe(false);
  });
});

describe('los enlaces de la guía', () => {
  it.each([
    ['odontologist', doctorRoutes],
    ['patient', patientRoutes],
  ] as const)('de %s llevan a secciones que existen en su panel', (role, routes) => {
    const paths = routes.map((r) => `/dashboard/${r.path}`);
    const links = GUIDE_TOPICS[role].flatMap((topic) => (topic.link ? [topic.link.path] : []));

    expect(links.length).toBeGreaterThan(3);
    for (const link of links) {
      expect(paths).toContain(link);
    }
  });
});
