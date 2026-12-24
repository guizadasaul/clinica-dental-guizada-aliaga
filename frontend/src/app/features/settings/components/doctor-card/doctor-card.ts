import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { initialsOf } from '../../../../shared/utils/initials.util';

/** Un estado en una línea: ícono y frase; `on` = nada pendiente (en verde). */
export interface DoctorCardState {
  readonly icon: string;
  readonly text: string;
  readonly on: boolean;
}

/**
 * Quién es el doctor: sus iniciales con el anillo del color de su agenda, el
 * nombre (el `h1` de la pantalla) y la especialidad. La usan «Mi perfil» del
 * doctor, su ficha en el panel del administrador y «Mi perfil» del propio
 * administrador (sin color de agenda); las acciones van proyectadas.
 */
@Component({
  selector: 'app-doctor-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './doctor-card.html',
  styleUrl: './doctor-card.scss',
})
export class DoctorCardComponent {
  readonly name = input.required<string>();
  /** El nombre de la pantalla, para lectores: «Mi perfil: Dra. María López». Sin nombre, es el título. */
  readonly screen = input.required<string>();
  readonly specialty = input<string | null>(null);
  readonly color = input<string | null>(null);
  readonly state = input<DoctorCardState | null>(null);

  protected readonly initials = computed(() => initialsOf(this.name()));
}
