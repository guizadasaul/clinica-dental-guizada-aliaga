import {
  ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideServiceWorker } from '@angular/service-worker';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { errorInterceptor } from './core/interceptors/error.interceptor';
import { AuthService } from './auth/application/auth.service';
import { AppUpdateService } from './features/pwa/services/app-update.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
    provideTranslateService({ defaultLanguage: 'es' }),
    provideTranslateHttpLoader({ prefix: '/assets/i18n/', suffix: '.json' }),
    // Instancia el cliente de Supabase antes de la primera navegación: si el
    // router normaliza la URL de /auth/callback?code=... antes de que el
    // cliente lea window.location, el intercambio PKCE se pierde.
    provideAppInitializer(() => {
      inject(AuthService);
    }),
    // App instalable (PWA): el service worker solo existe en los builds de
    // staging y producción (angular.json); con `ng serve` queda apagado para
    // que el caché no tape los cambios mientras se programa.
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    // Escucha desde el arranque si el service worker bajó una versión nueva.
    provideAppInitializer(() => {
      inject(AppUpdateService);
    }),
  ],
};
