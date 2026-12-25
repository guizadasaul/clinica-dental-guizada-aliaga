import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { WhatsappAssistantStatus } from '../../../settings/models/whatsapp-assistant.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { AdminDoctorSwitchComponent } from '../admin-doctor-switch/admin-doctor-switch';
import type { DoctorSwitchConfig } from '../admin-doctor-switch/admin-doctor-switch';

/** El estado en una frase: después de «Activado.» o «Desactivado.», el detalle. */
function detail(status: WhatsappAssistantStatus): string {
  if (!status.enabled) {
    return 'El asistente no le responde por WhatsApp. En su panel lo sigue usando.';
  }
  return status.link
    ? `Vinculó el número ${status.link.number}.`
    : 'Todavía no vinculó su WhatsApp.';
}

function action(status: WhatsappAssistantStatus, busy: boolean): string {
  if (status.enabled) {
    return busy ? 'Desactivando...' : 'Desactivar el asistente por WhatsApp';
  }
  return busy ? 'Activando...' : 'Activar el asistente por WhatsApp';
}

/**
 * «Asistente por WhatsApp» en la ficha de un doctor, para el administrador:
 * dice cómo está, qué pasa al cambiarlo y lo cambia con un botón que nombra
 * la acción. Es solo WhatsApp: en su panel el doctor lo sigue usando.
 */
@Component({
  selector: 'app-admin-doctor-whatsapp',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminDoctorSwitchComponent],
  template: `<app-admin-doctor-switch [doctorId]="doctorId()" [config]="config" />`,
})
export class AdminDoctorWhatsappComponent {
  private readonly adminDoctorsService = inject(AdminDoctorsService);

  readonly doctorId = input.required<string>();

  protected readonly config: DoctorSwitchConfig<WhatsappAssistantStatus> = {
    headingId: 'doctor-whatsapp',
    title: 'Asistente por WhatsApp',
    loadFailed: 'No pudimos cargar el asistente por WhatsApp de este doctor.',
    load: (id) => this.adminDoctorsService.getWhatsappAssistant(id),
    save: (id, enabled) => this.adminDoctorsService.setWhatsappAssistant(id, enabled),
    word: (status) => (status.enabled ? 'Activado.' : 'Desactivado.'),
    detail,
    consequence: (status) =>
      status.enabled
        ? 'Si lo desactivas, el asistente deja de responderle por WhatsApp y pierde el número vinculado. En su panel lo sigue usando.'
        : 'Si lo activas, tendrá que vincular su WhatsApp de nuevo desde «Mi perfil».',
    action,
    done: (enabled) =>
      enabled ? 'Asistente por WhatsApp activado.' : 'Asistente por WhatsApp desactivado.',
    failed: (enabled) =>
      enabled
        ? 'No pudimos activar el asistente por WhatsApp. Inténtalo de nuevo.'
        : 'No pudimos desactivar el asistente por WhatsApp. Inténtalo de nuevo.',
  };
}
