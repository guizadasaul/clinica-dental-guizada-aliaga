import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { AuthService } from '../../../../auth/application/auth.service';
import { CLINIC_CONTACT, telHref } from '../../../../shared/utils/contact-links.util';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { changeAppointmentHref } from '../../utils/patient-whatsapp';

/**
 * Lo que el paciente hace con una cita suya: pedir el cambio o la
 * cancelación (por WhatsApp a su doctor, con la cita ya escrita), ver cómo
 * llegar y llamar a la clínica. La decisión de mover la cita es del doctor.
 */
@Component({
  selector: 'app-patient-appointment-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [WhatsappIconComponent],
  templateUrl: './patient-appointment-actions.html',
  styleUrl: './patient-appointment-actions.scss',
})
export class PatientAppointmentActionsComponent {
  private readonly user = inject(AuthService).currentUser;

  readonly appointment = input.required<{
    appointmentDatetime: string;
    doctorName: string | null;
    doctorWhatsapp?: string | null;
  }>();
  /** En el inicio se muestra también la dirección. */
  readonly showAddress = input(false);

  protected readonly clinic = CLINIC_CONTACT;
  protected readonly callHref = telHref(CLINIC_CONTACT.phone);
  protected readonly changeHref = computed(() =>
    changeAppointmentHref(this.user()?.displayName, this.appointment()),
  );
}
