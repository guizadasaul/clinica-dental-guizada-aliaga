import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { catchError, of } from 'rxjs';
import { DoctorAgendaComponent } from '../../../appointments/components/doctor-agenda/doctor-agenda';
import type { AdminDoctorSummary } from '../../models/admin-doctor.model';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { doctorOptionLabel } from '../../utils/doctor-status';

/**
 * «Agenda» del administrador, solo para mirar: abre con la de la clínica entera
 * y un selector la deja en un doctor. El doctor y el día van en la URL
 * (?doctor=&dia=), así se vuelve al mismo lugar al recargar.
 */
@Component({
  selector: 'app-admin-agenda',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DoctorAgendaComponent],
  templateUrl: './admin-agenda.html',
  styleUrl: './admin-agenda.scss',
})
export class AdminAgendaComponent {
  private readonly router = inject(Router);

  /** ?doctor= de la URL; sin él, los de la clínica entera. */
  readonly doctor = input<string | undefined>(undefined);
  /** ?dia= de la URL. */
  readonly dia = input<string | undefined>(undefined);

  protected readonly doctorId = computed(() => this.doctor() ?? null);
  /** Si la lista no carga, la agenda común se ve igual. */
  protected readonly doctors = toSignal(
    inject(AdminDoctorsService)
      .getAll()
      .pipe(catchError(() => of<AdminDoctorSummary[]>([]))),
    { initialValue: [] },
  );
  protected readonly optionLabel = doctorOptionLabel;

  protected choose(event: Event): void {
    const id = (event.target as HTMLSelectElement).value;
    void this.router.navigate([], {
      queryParams: { doctor: id || null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
}
