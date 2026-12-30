import { inject } from '@angular/core';
import { Router, type CanMatchFn } from '@angular/router';
import { AuthService } from '../../../auth/application/auth.service';
import type { UserRole } from '../../../auth/models/authenticated-user.model';
import { attemptedUrl, holdRedirect, loginRedirect } from '../../../core/navigation/return-url';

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
    const url = attemptedUrl(router);
    switch (await auth.sessionState()) {
      case 'open':
        return auth.currentUser()?.role === role;
      case 'waiting':
        return holdRedirect(router, url);
      default:
        return loginRedirect(router, url);
    }
  };
}
