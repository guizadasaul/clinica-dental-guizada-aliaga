import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';
import { providePwa } from './app/features/pwa/pwa.providers';

bootstrapApplication(App, {
  ...appConfig,
  providers: [...appConfig.providers, providePwa()],
}).catch((err) => console.error(err));
