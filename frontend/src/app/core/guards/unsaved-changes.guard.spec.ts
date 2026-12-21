import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { unsavedChangesGuard, type HasUnsavedChanges } from './unsaved-changes.guard';

function run(component: Partial<HasUnsavedChanges> | null): boolean {
  return unsavedChangesGuard(
    component as HasUnsavedChanges,
    {} as ActivatedRouteSnapshot,
    {} as RouterStateSnapshot,
    {} as RouterStateSnapshot,
  ) as boolean;
}

describe('unsavedChangesGuard', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sin cambios deja salir sin preguntar', () => {
    const confirm = vi.spyOn(globalThis, 'confirm');
    expect(run({ hasUnsavedChanges: () => false })).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('una pantalla que no lo sabe deja salir', () => {
    expect(run({})).toBe(true);
    expect(run(null)).toBe(true);
  });

  it('con cambios pregunta y respeta la respuesta', () => {
    vi.spyOn(globalThis, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    expect(run({ hasUnsavedChanges: () => true })).toBe(false);
    expect(run({ hasUnsavedChanges: () => true })).toBe(true);
  });
});
