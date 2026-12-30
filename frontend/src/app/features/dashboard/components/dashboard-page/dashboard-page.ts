import {
  ChangeDetectionStrategy,
  Component,
  HostListener,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import {
  ActivatedRouteSnapshot,
  NavigationEnd,
  Router,
  RouterLink,
  RouterLinkActive,
  RouterOutlet,
  type IsActiveMatchOptions,
} from '@angular/router';
import { catchError, filter, from, map, of } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { LogoComponent } from '../../../../shared/ui/logo/logo';
import { ToastHostComponent } from '../../../../shared/ui/toast/toast-host';
import { ChatWidgetComponent } from '../../../chatbot/components/chat-widget/chat-widget';
import { PhoneReminderCardComponent } from '../../../guide/components/phone-reminder-card/phone-reminder-card';
import { GUIDE_PATH, hasGuide } from '../../../guide/guide.model';
import { LogoutDialogComponent } from '../../../pwa/components/logout-dialog/logout-dialog';
import { PwaSetupCardComponent } from '../../../pwa/components/pwa-setup-card/pwa-setup-card';
import { LogoutConfirmService } from '../../../pwa/services/logout-confirm.service';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';
import { TestimonialsService } from '../../../testimonials/services/testimonials.service';

interface NavItem {
  readonly icon: string;
  readonly label: string;
  readonly path: string;
  /** Inicio solo se marca en /dashboard, no en cada sección que cuelga de ahí. */
  readonly exact?: boolean;
  /** Globo con la cantidad de comentarios por revisar (admin). */
  readonly badge?: 'testimonials';
  /** Casi no se usa: en el celular no ocupa la barra, va en el menú de la cuenta. */
  readonly rare?: boolean;
}

const HOME: NavItem = { icon: 'home', label: 'Inicio', path: '/dashboard', exact: true };

// Los mismos destinos, en el mismo orden, en el menú lateral y en la barra
// inferior del celular, donde entran cinco. Lo de cada día, adelante.
const DOCTOR_NAV: NavItem[] = [
  HOME,
  { icon: 'calendar_month', label: 'Agenda', path: '/dashboard/agenda' },
  { icon: 'group', label: 'Pacientes', path: '/dashboard/pacientes' },
  { icon: 'payments', label: 'Finanzas', path: '/dashboard/finanzas' },
];

/**
 * «Mi perfil» del doctor y del administrador no está en el menú: se llega desde
 * su nombre, al pie del menú lateral, y en el celular desde el menú de la cuenta.
 */
const PROFILE_PATH = '/dashboard/perfil';

const ADMIN_NAV: NavItem[] = [
  HOME,
  { icon: 'calendar_month', label: 'Agenda', path: '/dashboard/agenda' },
  { icon: 'stethoscope', label: 'Doctores', path: '/dashboard/doctores' },
  { icon: 'sell', label: 'Precios', path: '/dashboard/precios' },
  { icon: 'rate_review', label: 'Comentarios', path: '/dashboard/comentarios', badge: 'testimonials' },
  { icon: 'receipt_long', label: 'Recibos', path: '/dashboard/recibos', rare: true },
];

const PATIENT_NAV: NavItem[] = [
  HOME,
  { icon: 'calendar_month', label: 'Citas', path: '/dashboard/citas' },
  { icon: 'dentistry', label: 'Tratamientos', path: '/dashboard/tratamientos' },
  { icon: 'payments', label: 'Pagos', path: '/dashboard/pagos' },
  { icon: 'person', label: 'Mis datos', path: '/dashboard/mis-datos' },
];

const EXACT: IsActiveMatchOptions = {
  paths: 'exact',
  queryParams: 'ignored',
  fragment: 'ignored',
  matrixParams: 'ignored',
};
const SECTION: IsActiveMatchOptions = { ...EXACT, paths: 'subset' };

const ROLE_LABEL: Record<string, string> = {
  odontologist: 'Odontólogo',
  patient: 'Paciente',
  admin: 'Administrador',
};

/** ¿Es el Inicio del panel (/dashboard, sin sección)? */
function isPanelHome(url: string): boolean {
  return url.split(/[?#]/)[0] === '/dashboard';
}

/** ¿La pantalla abierta pide el margen de página? (`data: { page: true }` en su ruta). */
function wantsPagePadding(root: ActivatedRouteSnapshot): boolean {
  let route: ActivatedRouteSnapshot | null = root;
  while (route?.firstChild) {
    route = route.firstChild;
  }
  return route?.data['page'] === true;
}

@Component({
  selector: 'app-dashboard-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    LogoComponent,
    ChatWidgetComponent,
    ToastHostComponent,
    PwaSetupCardComponent,
    PhoneReminderCardComponent,
    LogoutDialogComponent,
  ],
  templateUrl: './dashboard-page.html',
  styleUrl: './dashboard-page.scss',
})
export class DashboardPageComponent {
  private readonly authService = inject(AuthService);
  private readonly router = inject(Router);
  private readonly testimonials = inject(TestimonialsService);
  protected readonly logoutConfirm = inject(LogoutConfirmService);

  protected readonly user = this.authService.currentUser;
  protected readonly role = computed(() => this.user()?.role ?? null);
  /** Terminó el /auth/sync: si para entonces no hay rol, el panel no se pudo cargar. */
  protected readonly syncSettled = toSignal(
    from(this.authService.waitForSync()).pipe(
      map(() => true),
      catchError(() => of(true)),
    ),
    { initialValue: false },
  );
  protected readonly accountOpen = signal(false);

  protected readonly navItems = computed<NavItem[]>(() => {
    switch (this.role()) {
      case 'odontologist':
        return DOCTOR_NAV;
      case 'admin':
        return ADMIN_NAV;
      case 'patient':
        return PATIENT_NAV;
      default:
        return [];
    }
  });

  protected readonly barItems = computed(() => this.navItems().filter((item) => !item.rare));
  protected readonly rareItems = computed(() => this.navItems().filter((item) => item.rare));

  /** El doctor y el administrador tienen «Mi perfil»; el paciente, «Mis datos» en su menú. */
  protected readonly profilePath = computed(() => {
    const role = this.role();
    return role === 'odontologist' || role === 'admin' ? PROFILE_PATH : null;
  });

  /** «Guía de uso» en el menú de la cuenta del celular; el administrador no tiene. */
  protected readonly guidePath = computed(() => (hasGuide(this.role()) ? GUIDE_PATH : null));

  /** Falta su teléfono: ese recordatorio va primero y la tarjeta de la app espera. */
  protected readonly phoneMissing = computed(() => {
    const role = this.role();
    return hasGuide(role) && !this.user()?.phone ? role : null;
  });

  protected readonly roleLabel = computed(() => ROLE_LABEL[this.role() ?? ''] ?? '');

  protected readonly displayName = computed(() => this.user()?.displayName ?? 'Usuario');

  /** Iniciales para el avatar cuando la cuenta no tiene foto. */
  protected readonly initials = computed(() => {
    const words = this.displayName()
      .replace(/^(Dr|Dra)\.?\s+/i, '')
      .split(/\s+/)
      .filter(Boolean);
    return words
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase())
      .join('');
  });

  protected readonly padded = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => wantsPagePadding(this.router.routerState.snapshot.root)),
    ),
    { initialValue: wantsPagePadding(this.router.routerState.snapshot.root) },
  );

  /** En Inicio va la tarjeta para instalar la app y activar los avisos. */
  protected readonly isHome = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map(() => isPanelHome(this.router.url)),
    ),
    { initialValue: isPanelHome(this.router.url) },
  );

  protected readonly pendingTestimonials = this.testimonials.pendingCount;

  constructor() {
    // El servicio de avisos tiene que existir en cualquier pantalla del panel,
    // aunque ninguna lo muestre: es el que hace que este dispositivo deje de
    // recibir avisos de la cuenta al cerrar sesión.
    inject(PushNotificationsService);
    // El globo de Comentarios: se pide una vez al entrar como admin.
    effect(() => {
      if (this.role() === 'admin') {
        this.testimonials.refreshPendingCount();
      }
    });
    this.router.events
      .pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.accountOpen.set(false));
  }

  protected activeOptions(item: NavItem): IsActiveMatchOptions {
    return item.exact ? EXACT : SECTION;
  }

  protected badgeFor(item: NavItem): number | null {
    if (item.badge !== 'testimonials') {
      return null;
    }
    const count = this.pendingTestimonials();
    return count && count > 0 ? count : null;
  }

  protected toggleAccount(): void {
    this.accountOpen.update((open) => !open);
  }

  @HostListener('document:keydown.escape')
  protected closeAccount(): void {
    this.accountOpen.set(false);
  }

  /** Tocar fuera del menú de la cuenta lo cierra. */
  @HostListener('document:click', ['$event'])
  protected onDocumentClick(event: MouseEvent): void {
    if (!this.accountOpen()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.account')) {
      this.accountOpen.set(false);
    }
  }

  protected reload(): void {
    globalThis.location.reload();
  }

  /**
   * Primero sale del panel y después cierra la sesión: si la pantalla tiene
   * cambios sin guardar, su guard pregunta con la sesión viva, y si la persona
   * decide quedarse, la sesión sigue abierta. El ingreso no redirige a quien
   * tiene sesión, así que la navegación no rebota.
   */
  protected async logout(): Promise<void> {
    this.accountOpen.set(false);
    if (!(await this.logoutConfirm.ask())) {
      return;
    }
    const left = await this.router.navigate(['/auth/login']);
    if (!left) {
      return;
    }
    await this.authService.logout();
  }
}
