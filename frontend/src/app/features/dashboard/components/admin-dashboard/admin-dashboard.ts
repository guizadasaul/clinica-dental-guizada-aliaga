import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { ReportsPageComponent, type ReportFilters } from '../../../reports/components/reports-page/reports-page';
import { AdminDoctorsService } from '../../../admin/services/admin-doctors.service';
import { doctorStatus } from '../../../admin/utils/doctor-status';
import { TestimonialsService } from '../../../testimonials/services/testimonials.service';
import { adminHeadline } from '../../utils/admin-headline';
import { firstNameOf, helloLine } from '../../utils/panel-text';

/**
 * Inicio del administrador, con la misma forma que el del doctor: la línea del
 * saludo, un titular que dice lo que espera una decisión suya (con el enlace
 * que lo resuelve) y, debajo, cómo va la clínica. Los filtros de los reportes
 * van en la URL.
 */
@Component({
  selector: 'app-admin-dashboard',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, ReportsPageComponent],
  templateUrl: './admin-dashboard.html',
  styleUrl: './admin-dashboard.scss',
})
export class AdminDashboardComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly testimonials = inject(TestimonialsService);

  /** Filtros de los reportes, desde la URL. */
  readonly periodo = input<string | undefined>(undefined);
  readonly desde = input<string | undefined>(undefined);
  readonly hasta = input<string | undefined>(undefined);
  readonly doctor = input<string | undefined>(undefined);
  readonly pestana = input<string | undefined>(undefined);

  protected readonly hello = computed(() =>
    helloLine(firstNameOf(this.authService.currentUser()?.displayName, 'Administrador')),
  );

  /** Dados de alta que todavía no usaron su invitación: undefined mientras carga, null si falló. */
  private readonly pendingDoctors = toSignal(
    inject(AdminDoctorsService)
      .getAll()
      .pipe(
        map((doctors) => doctors.filter((doctor) => doctorStatus(doctor) === 'pending')),
        catchError(() => of(null)),
      ),
  );

  /** null mientras carga: nunca "estás al día" antes de saberlo. */
  protected readonly headline = computed(() => {
    const comments = this.testimonials.pendingCount();
    const doctors = this.pendingDoctors();
    const loading = doctors === undefined || (comments === null && !this.testimonials.pendingFailed());
    return loading ? null : adminHeadline(comments, doctors);
  });

  protected readonly reportFilters = computed<Partial<ReportFilters>>(() => ({
    preset: this.periodo() as ReportFilters['preset'] | undefined,
    from: this.desde() ?? null,
    to: this.hasta() ?? null,
    doctorId: this.doctor() ?? null,
    tab: this.pestana() === 'financiero' ? 'financial' : 'operational',
  }));

  constructor() {
    this.testimonials.refreshPendingCount();
  }

  /** replaceUrl: cambiar un filtro no suma entradas al historial. */
  protected rememberFilters(filters: ReportFilters): void {
    void this.router.navigate([], {
      queryParams: {
        periodo: filters.preset,
        desde: filters.from,
        hasta: filters.to,
        doctor: filters.doctorId,
        pestana: filters.tab === 'financial' ? 'financiero' : null,
      },
      replaceUrl: true,
    });
  }
}
