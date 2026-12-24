import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { GUIDE_PATH, type GuideRole } from '../../guide.model';

/**
 * «Falta tu teléfono» en Inicio: se ve hasta que lo pone, sin forma de
 * cerrarla. Lleva al paso de la guía donde se escribe.
 */
@Component({
  selector: 'app-phone-reminder-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink],
  templateUrl: './phone-reminder-card.html',
  styleUrl: './phone-reminder-card.scss',
})
export class PhoneReminderCardComponent {
  readonly role = input.required<GuideRole>();
  protected readonly path = GUIDE_PATH;
}
