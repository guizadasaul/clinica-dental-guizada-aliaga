import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import type { AssistantAdminAccessStatus } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { AdminDoctorSwitchComponent } from '../admin-doctor-switch/admin-doctor-switch';
import type { DoctorSwitchConfig } from '../admin-doctor-switch/admin-doctor-switch';

function action(status: AssistantAdminAccessStatus, busy: boolean): string {
  if (status.enabled) {
    return busy ? 'Quitando el permiso...' : 'Quitar permiso de administrador';
  }
  return busy ? 'Dando el permiso...' : 'Dar permiso de administrador';
}

/**
 * «Permiso de administrador en el asistente» en la ficha de un doctor, para
 * el administrador. Con el permiso, ese doctor le pregunta al asistente
 * también por lo de la clínica entera. No cambia su cuenta ni su panel, y no
 * pide confirmación: se deshace con el mismo botón.
 */
@Component({
  selector: 'app-admin-doctor-assistant-access',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [AdminDoctorSwitchComponent],
  template: `<app-admin-doctor-switch [doctorId]="doctorId()" [config]="config" />`,
})
export class AdminDoctorAssistantAccessComponent {
  private readonly adminDoctorsService = inject(AdminDoctorsService);

  readonly doctorId = input.required<string>();

  protected readonly config: DoctorSwitchConfig<AssistantAdminAccessStatus> = {
    headingId: 'doctor-assistant-access',
    title: 'Permiso de administrador en el asistente',
    loadFailed: 'No pudimos cargar el permiso de administrador de este doctor.',
    load: (id) => this.adminDoctorsService.getAssistantAdminAccess(id),
    save: (id, enabled) => this.adminDoctorsService.setAssistantAdminAccess(id, enabled),
    word: (status) => (status.enabled ? 'Con permiso.' : 'Sin permiso.'),
    detail: () => '',
    consequence: (status) =>
      status.enabled
        ? 'Si se lo quitas, el asistente deja de responderle eso desde su siguiente mensaje.'
        : 'Si se lo das, podrá preguntarle al asistente por los reportes, los cobros de toda la clínica, los doctores, los comentarios por aprobar y el gasto del asistente, en su panel y por su WhatsApp vinculado. Solo consulta, y su panel sigue siendo el de doctor.',
    action,
    done: (enabled) =>
      enabled ? 'Permiso de administrador dado.' : 'Permiso de administrador quitado.',
    failed: (enabled) =>
      enabled
        ? 'No pudimos dar el permiso de administrador. Inténtalo de nuevo.'
        : 'No pudimos quitar el permiso de administrador. Inténtalo de nuevo.',
  };
}
