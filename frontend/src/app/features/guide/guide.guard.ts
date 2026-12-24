import { inject } from '@angular/core';
import { Router, type CanActivateFn } from '@angular/router';
import { AuthService } from '../../auth/application/auth.service';
import { GUIDE_PATH } from './guide.model';

/**
 * La guía se abre sola la primera vez que un doctor o un paciente llega a su
 * Inicio. Va solo en la ruta de Inicio: un enlace directo a una cita o a un
 * pago no se interrumpe. `roleMatch` ya esperó la sesión y el /auth/sync.
 */
export const guideGuard: CanActivateFn = () => {
  const router = inject(Router);
  return inject(AuthService).currentUser()?.guideSeenAt === null ? router.createUrlTree([GUIDE_PATH]) : true;
};
