import { inject } from '@angular/core';
import { Router, type CanMatchFn } from '@angular/router';
import { AuthService } from '../../../auth/application/auth.service';
import type { UserRole } from '../../../auth/models/authenticated-user.model';

/**
 * Las secciones del panel dependen del rol: /dashboard/agenda es del doctor y
 * /dashboard/citas del paciente. Cada grupo de rutas solo coincide con su rol;
 * una dirección de otro rol cae en el "**" de su grupo y vuelve a su inicio.
 *
 * Corre antes que los canActivate del panel, así que espera a la sesión y al
 * /auth/sync por su cuenta: el rol vive en la base, no en el token.
 */
export function roleMatch(role: UserRole): CanMatchFn {
  return async () => {
    // Cada inject() antes del primer await: después ya no hay contexto de inyección.
    const auth = inject(AuthService);
    const router = inject(Router);
    await auth.authReady;
    if (auth.currentUser() === null) {
      return router.createUrlTree(['/auth/login']);
    }
    await auth.waitForSync();
    return auth.currentUser()?.role === role;
  };
}
