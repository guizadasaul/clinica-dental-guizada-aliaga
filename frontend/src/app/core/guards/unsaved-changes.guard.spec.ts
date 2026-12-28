import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { UNSAVED_CHANGES_MESSAGE, unsavedChangesGuard, type HasUnsavedChanges } from './unsaved-changes.guard';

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

  it('si la pantalla sabe qué se pierde, pregunta con su mensaje; si no, con el general', () => {
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(true);
    run({ hasUnsavedChanges: () => true, unsavedChangesMessage: () => 'Solo se pierde el paso 3.' });
    run({ hasUnsavedChanges: () => true });
    expect(confirm.mock.calls).toEqual([['Solo se pierde el paso 3.'], [UNSAVED_CHANGES_MESSAGE]]);
  });
});
