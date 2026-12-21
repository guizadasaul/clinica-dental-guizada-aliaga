import {
  Component,
  ChangeDetectionStrategy,
  DOCUMENT,
  DestroyRef,
  inject,
  computed,
  effect,
  signal,
  HostListener,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '../../../../auth/application/auth.service';
import { PatientDashboardComponent } from '../patient-dashboard/patient-dashboard';
import { DoctorDashboardComponent } from '../doctor-dashboard/doctor-dashboard';
import { AdminDashboardComponent } from '../admin-dashboard/admin-dashboard';
import { LogoComponent } from '../../../../shared/ui/logo/logo';
import { ChatWidgetComponent } from '../../../chatbot/components/chat-widget/chat-widget';
import { UpdateBannerComponent } from '../../../pwa/components/update-banner/update-banner';
import { PwaSetupCardComponent } from '../../../pwa/components/pwa-setup-card/pwa-setup-card';
import { PwaSidebarActionsComponent } from '../../../pwa/components/pwa-sidebar-actions/pwa-sidebar-actions';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';

/** Color de la barra del navegador en el panel: el negro de su barra superior. */
const PANEL_THEME_COLOR = '#000000';

interface NavItem {
  readonly icon: string;
  readonly label: string;
  readonly key: string;
}

const PATIENT_NAV: NavItem[] = [
  { icon: 'home', label: 'Inicio', key: 'home' },
  { icon: 'calendar_month', label: 'Mis Citas', key: 'appointments' },
  { icon: 'history', label: 'Mi Historial', key: 'history' },
  { icon: 'request_quote', label: 'Mi Presupuesto', key: 'quote' },
  { icon: 'person', label: 'Mi Perfil', key: 'profile' },
];

const DOCTOR_NAV: NavItem[] = [
  { icon: 'home', label: 'Inicio', key: 'home' },
  { icon: 'calendar_month', label: 'Agenda', key: 'schedule' },
  { icon: 'group', label: 'Pacientes', key: 'patients' },
  { icon: 'payments', label: 'Finanzas', key: 'finances' },
  { icon: 'settings', label: 'Configuración', key: 'settings' },
];

const ADMIN_NAV: NavItem[] = [
  { icon: 'home', label: 'Inicio', key: 'home' },
  { icon: 'group', label: 'Doctores', key: 'doctors' },
  { icon: 'bar_chart', label: 'Reportes', key: 'reports' },
  { icon: 'rate_review', label: 'Comentarios', key: 'testimonials' },
];

@Component({
  selector: 'app-dashboard-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    PatientDashboardComponent,
    DoctorDashboardComponent,
    AdminDashboardComponent,
    LogoComponent,
    ChatWidgetComponent,
    UpdateBannerComponent,
    PwaSetupCardComponent,
    PwaSidebarActionsComponent,
  ],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPageComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly push = inject(PushNotificationsService);

  protected readonly user = this.authService.currentUser;
  protected readonly activeNav = signal('home');
  protected readonly sidebarOpen = signal(false);

  protected readonly role = computed(() => this.user()?.role ?? null);

  protected readonly navItems = computed<NavItem[]>(() => {
    switch (this.role()) {
      case 'odontologist':
        return DOCTOR_NAV;
      case 'admin':
        return ADMIN_NAV;
      default:
        return PATIENT_NAV;
    }
  });

  protected readonly roleLabel = computed(() => {
    const r = this.role();
    if (r === 'odontologist') {
      return 'Odontólogo';
    }
    if (r === 'patient') {
      return 'Paciente';
    }
    if (r === 'admin') {
      return 'Administrador';
    }
    return '';
  });

  protected readonly displayName = computed(() => {
    const name = this.user()?.displayName;
    if (!name) {
      return 'Usuario';
    }
    return name.split(' ')[0];
  });

  constructor() {
    this.useDarkThemeColor();

    // Enlace directo a una sección (`/dashboard?seccion=schedule`): lo usan
    // los avisos push para abrir donde está lo que avisan. Se aplica cuando
    // se conoce el rol (la key tiene que existir en su menú) y se limpia de la
    // URL, para que recargar o volver no fuerce otra vez esa sección.
    const requested = this.route.snapshot.queryParamMap.get('seccion');
    if (requested) {
      const applied = effect(() => {
        if (this.role() === null) {
          return;
        }
        if (this.navItems().some((item) => item.key === requested)) {
          this.activeNav.set(requested);
        }
        applied.destroy();
        void this.router.navigate([], {
          relativeTo: this.route,
          queryParams: { seccion: null },
          queryParamsHandling: 'merge',
          replaceUrl: true,
        });
      });
    }
  }

  protected setActive(key: string): void {
    this.activeNav.set(key);
    this.sidebarOpen.set(false);
  }

  protected toggleSidebar(): void {
    this.sidebarOpen.update((v) => !v);
  }

  /** Escape cierra el menú lateral en mobile, igual que tocar el fondo oscuro. */
  @HostListener('document:keydown.escape')
  protected closeSidebar(): void {
    this.sidebarOpen.set(false);
  }

  /**
   * En el navegador del celular, la barra de arriba toma el negro del panel
   * mientras se lo ve (la landing usa el crema de index.html) y lo devuelve al
   * salir. Instalada, la app ya usa el negro (ver index.html).
   */
  private useDarkThemeColor(): void {
    const meta = inject(DOCUMENT).querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]:not([media])',
    );
    if (!meta) {
      return;
    }
    const previous = meta.content;
    meta.content = PANEL_THEME_COLOR;
    inject(DestroyRef).onDestroy(() => (meta.content = previous));
  }

  protected async logout(): Promise<void> {
    // Antes de cerrar la sesión (el borrado necesita el token): este
    // dispositivo deja de recibir los avisos de la cuenta.
    await this.push.forgetDevice();
    await this.authService.logout();
    await this.router.navigate(['/auth/login']);
  }
}
