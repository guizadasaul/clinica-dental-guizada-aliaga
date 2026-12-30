import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { Injector, inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from '../../auth/application/auth.service';
import { attemptedUrl, holdRedirect, loginRedirect } from '../navigation/return-url';

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const injector = inject(Injector);

  return next(req).pipe(
    catchError((error: HttpErrorResponse) => {
      const url = attemptedUrl(router);
      // Ya está iniciando sesión, o esperando la conexión: no se lo mueve.
      if (error.status === 401 && !/^\/auth\/(login|sin-conexion)/.test(url)) {
        // Sin token en el pedido pero con la sesión guardada: no se pudo
        // renovar por falta de señal. La persona no cerró su sesión.
        const waiting =
          !req.headers.has('Authorization') && injector.get(AuthService).hasSavedSession();
        void router.navigateByUrl(waiting ? holdRedirect(router, url) : loginRedirect(router, url));
      }
      return throwError(() => error);
    }),
  );
};
