import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router } from '@angular/router';
import { PatientsListComponent, type PatientsListState } from '../patients-list/patients-list';
import type { Patient } from '../../models/patient.model';

/**
 * /dashboard/pacientes: la lista con la búsqueda, "Los míos" y la página en la
 * URL (?q=, ?mios=1, ?pagina=), así que volver desde una ficha la deja igual.
 * Cada acción de una fila lleva a su pantalla.
 */
@Component({
  selector: 'app-patients-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [PatientsListComponent],
  template: `<app-patients-list
    [initialState]="state()"
    (stateChange)="remember($event)"
    (startWizard)="register($event)"
    (newPatient)="newPatient()"
    (registerDiagnosis)="registerDiagnosis($event)"
    (registerTreatment)="registerTreatment($event)"
  />`,
})
export class PatientsPageComponent {
  private readonly router = inject(Router);

  readonly q = input<string | undefined>(undefined);
  readonly mios = input<string | undefined>(undefined);
  readonly pagina = input<string | undefined>(undefined);

  protected readonly state = computed<PatientsListState>(() => ({
    q: this.q() ?? '',
    mine: this.mios() === '1',
    page: Math.max(1, Number(this.pagina()) || 1),
  }));

  protected remember(state: PatientsListState): void {
    // replaceUrl: escribir o pasar de página no llena el historial.
    void this.router.navigate([], {
      queryParams: {
        q: state.q.trim() || null,
        mios: state.mine ? 1 : null,
        pagina: state.page > 1 ? state.page : null,
      },
      replaceUrl: true,
    });
  }

  protected register(userId: string): void {
    void this.router.navigate(['/dashboard/pacientes/nuevo'], { queryParams: { usuario: userId } });
  }

  protected newPatient(): void {
    void this.router.navigate(['/dashboard/pacientes/nuevo']);
  }

  protected registerDiagnosis(patient: Patient): void {
    void this.router.navigate(['/dashboard/pacientes', patient.id, 'diagnostico'], {
      queryParams: { modo: 'registrar' },
    });
  }

  protected registerTreatment(patientId: string): void {
    void this.router.navigate(['/dashboard/pacientes', patientId, 'tratamiento']);
  }
}
