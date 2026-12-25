import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GUIDE_PATH } from '../../guide.model';

/** «Guía de uso» en «Mi perfil» del doctor y en «Mis datos» del paciente. */
@Component({
  selector: 'app-guide-link',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './guide-link.html',
  styleUrl: './guide-link.scss',
})
export class GuideLinkComponent {
  protected readonly path = GUIDE_PATH;
}
