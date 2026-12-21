import { ApplicationConfig, inject, provideAppInitializer, provideBrowserGlobalErrorListeners } from '@angular/core';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

import { routes } from './app.routes';
import { authInterceptor } from './core/interceptors/auth.interceptor';
import { errorInterceptor } from './core/interceptors/error.interceptor';
import { AuthService } from './auth/application/auth.service';
import { PanelTitleStrategy } from './shared/services/panel-title.strategy';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    // Título de la pestaña = la sección del menú ("Agenda · Clínica Guizada Aliaga").
    { provide: TitleStrategy, useExisting: PanelTitleStrategy },
    provideHttpClient(withInterceptors([authInterceptor, errorInterceptor])),
    provideTranslateService({ defaultLanguage: 'es' }),
    provideTranslateHttpLoader({ prefix: '/assets/i18n/', suffix: '.json' }),
    // Instancia el cliente de Supabase antes de la primera navegación: si el
    // router normaliza la URL de /auth/callback?code=... antes de que el
    // cliente lea window.location, el intercambio PKCE se pierde.
    provideAppInitializer(() => {
      inject(AuthService);
    }),
  ],
};
