import {
  type EnvironmentProviders,
  Injector,
  inject,
  isDevMode,
  makeEnvironmentProviders,
  provideAppInitializer,
} from '@angular/core';
import { provideServiceWorker } from '@angular/service-worker';
import { BEFORE_LOGOUT } from '../../auth/application/before-logout.token';
import { AppUpdateService } from './services/app-update.service';
import { PwaInstallService } from './services/pwa-install.service';
import { ThemeColorService } from './services/theme-color.service';

/**
 * La app instalable (PWA): service worker, aviso de versión nueva, instalar
 * en la pantalla de inicio y avisos push. El service worker solo existe en
 * los builds de staging y producción (angular.json); con `ng serve` queda
 * apagado para que el caché no tape los cambios mientras se programa.
 */
export function providePwa(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideServiceWorker('ngsw-worker.js', {
      enabled: !isDevMode(),
      registrationStrategy: 'registerWhenStable:30000',
    }),
    // Desde el arranque: el navegador avisa una sola vez, temprano, que la app
    // se puede instalar, y el service worker puede traer una versión nueva
    // mientras se está en cualquier pantalla.
    provideAppInitializer(() => {
      inject(PwaInstallService);
      inject(AppUpdateService);
      inject(ThemeColorService);
    }),
    // Al cerrar sesión, este dispositivo deja de recibir los avisos de la cuenta.
    // Import dinámico: el servicio de avisos viaja con el panel, no en la carga
    // inicial de la landing.
    {
      provide: BEFORE_LOGOUT,
      multi: true,
      useFactory: () => {
        const injector = inject(Injector);
        return async () => {
          const { PushNotificationsService } =
            await import('./services/push-notifications.service');
          await injector.get(PushNotificationsService).forgetDevice();
        };
      },
    },
  ]);
}
