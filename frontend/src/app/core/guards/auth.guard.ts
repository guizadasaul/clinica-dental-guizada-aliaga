import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../../auth/application/auth.service';
import { holdRedirect, loginRedirect } from '../navigation/return-url';

export const authGuard: CanActivateFn = async (_route, state) => {
  const authService = inject(AuthService);
  const router = inject(Router);

  // Espera a que Supabase restaure la sesión guardada antes de decidir. Sin
  // conexión, la sesión sigue ahí: no se manda a nadie a iniciarla de nuevo.
  switch (await authService.sessionState()) {
    case 'open':
      return true;
    case 'waiting':
      return holdRedirect(router, state.url);
    default:
      return loginRedirect(router, state.url);
  }
};
