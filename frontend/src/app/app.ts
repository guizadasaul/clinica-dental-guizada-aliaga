import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { UpdateBannerComponent } from './features/pwa/components/update-banner/update-banner';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, UpdateBannerComponent],
  templateUrl: './app.html',
})
export class App {
  constructor() {
    const translate = inject(TranslateService);
    translate.use('es');
  }
}
