import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router, RouterLink } from '@angular/router';
import { catchError, map, of } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { ReportsPageComponent, type ReportFilters } from '../../../reports/components/reports-page/reports-page';
import { AdminDoctorsService } from '../../../admin/services/admin-doctors.service';
import { TestimonialsService } from '../../../testimonials/services/testimonials.service';

/**
 * Inicio del administrador: lo que espera una decisión suya ("Para revisar")
 * y, debajo, los reportes completos. Antes el inicio repetía los seis números
 * de Reportes y no ofrecía nada para hacer; ahora son una sola pantalla.
 * Los filtros de los reportes van en la URL.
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

  protected readonly firstName = computed(() => {
    const name = this.authService.currentUser()?.displayName;
    return name ? name.split(' ')[0] : 'Administrador';
  });

  protected readonly greeting = computed(() => {
    const hour = new Date().getHours();
    if (hour < 12) {
      return 'Buenos días';
    }
    if (hour < 19) {
      return 'Buenas tardes';
    }
    return 'Buenas noches';
  });

  protected readonly pendingComments = this.testimonials.pendingCount;

  /** Doctores dados de alta que todavía no usaron su invitación (null mientras carga o si falla). */
  protected readonly pendingDoctors = toSignal(
    inject(AdminDoctorsService)
      .getAll()
      .pipe(
        map((doctors) => doctors.filter((d) => d.isActive && d.registrationStatus === 'pending').length),
        catchError(() => of(null)),
      ),
    { initialValue: null },
  );

  protected readonly allClear = computed(
    () => this.pendingComments() === 0 && this.pendingDoctors() === 0,
  );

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
