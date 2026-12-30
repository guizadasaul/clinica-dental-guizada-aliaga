import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';

/** «Continuar con Google», igual en el inicio de sesión y en el registro. */
@Component({
  selector: 'app-google-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './google-button.html',
  styleUrl: './google-button.scss',
})
export class GoogleButtonComponent {
  readonly label = input('Continuar con Google');
  readonly loadingLabel = input('Conectando...');
  readonly loading = input(false);
  readonly disabled = input(false);
  readonly pressed = output<void>();
}
