import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PwaSheetService } from '../../services/pwa-sheet.service';
import { PwaSheetComponent } from '../pwa-sheet/pwa-sheet';

/** Donde se dibuja la hoja de la app instalable: en la raíz, encima del resto de la pantalla. */
@Component({
  selector: 'app-pwa-sheet-host',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PwaSheetComponent],
  template: `
    @if (sheet.mode(); as mode) {
      <app-pwa-sheet [mode]="mode" (closed)="sheet.close()" />
    }
  `,
})
export class PwaSheetHostComponent {
  protected readonly sheet = inject(PwaSheetService);
}
