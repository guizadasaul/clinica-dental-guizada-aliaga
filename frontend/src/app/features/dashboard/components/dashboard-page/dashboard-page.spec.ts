import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import { DashboardPageComponent } from './dashboard-page';
import { AuthService } from '../../../../auth/application/auth.service';
import { TestimonialsService } from '../../../testimonials/services/testimonials.service';
import { ChatWidgetComponent } from '../../../chatbot/components/chat-widget/chat-widget';
import { PwaSetupCardComponent } from '../../../pwa/components/pwa-setup-card/pwa-setup-card';
import { PwaSidebarActionsComponent } from '../../../pwa/components/pwa-sidebar-actions/pwa-sidebar-actions';

@Component({ selector: 'app-home-stub', standalone: true, template: 'inicio' })
class HomeStub {}
@Component({ selector: 'app-section-stub', standalone: true, template: 'sección' })
class SectionStub {}
@Component({ selector: 'app-chat-widget', standalone: true, template: 'asistente' })
class ChatWidgetStub {}
@Component({ selector: 'app-pwa-setup-card', standalone: true, template: 'tarjeta app' })
class PwaSetupCardStub {
  readonly role = input<string>();
}
@Component({
  selector: 'app-pwa-sidebar-actions',
  standalone: true,
  template: '<button type="button" class="pwa-row" (click)="picked.emit()">Notificaciones</button>',
})
class PwaSidebarActionsStub {
  readonly variant = input<'sidebar' | 'menu'>('sidebar');
  readonly picked = output<void>();
}

type Role = 'patient' | 'odontologist' | 'admin';

interface SetupOptions {
  role?: Role | null;
  displayName?: string | null;
  photoURL?: string | null;
  pendingTestimonials?: number | null;
  /** El /auth/sync no termina nunca (sigue cargando). */
  syncPending?: boolean;
  url?: string;
}

async function setup(options: SetupOptions = {}) {
  const role = options.role === undefined ? 'odontologist' : options.role;
  const auth = {
    currentUser: signal(
      role === null
        ? null
        : { role, displayName: options.displayName ?? 'Ana Pérez', photoURL: options.photoURL ?? null },
    ),
    logout: vi.fn().mockResolvedValue(undefined),
    waitForSync: vi.fn(() => (options.syncPending ? new Promise<void>(() => undefined) : Promise.resolve())),
  };
  const testimonials = {
    pendingCount: signal<number | null>(options.pendingTestimonials ?? null),
    refreshPendingCount: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        {
          path: 'dashboard',
          component: DashboardPageComponent,
          children: [
            { path: '', component: HomeStub },
            { path: 'agenda', component: SectionStub, data: { page: true } },
            { path: 'citas', component: SectionStub, data: { page: true } },
          ],
        },
        { path: 'auth/login', component: SectionStub },
      ]),
      { provide: AuthService, useValue: auth },
      { provide: TestimonialsService, useValue: testimonials },
    ],
  });
  TestBed.overrideComponent(DashboardPageComponent, {
    remove: { imports: [ChatWidgetComponent, PwaSetupCardComponent, PwaSidebarActionsComponent] },
    add: { imports: [ChatWidgetStub, PwaSetupCardStub, PwaSidebarActionsStub] },
  });
  const harness = await RouterTestingHarness.create(options.url ?? '/dashboard');
  await Promise.resolve();
  harness.detectChanges();
  const labels = (selector: string) =>
    [...(harness.fixture.nativeElement as HTMLElement).querySelectorAll(selector)].map((l) =>
      (l.querySelector('.sidebar__label, .bottom-nav__label') ?? l).textContent?.replace(/\s+/g, ' ').trim(),
    );
  return { harness, root: harness.fixture.nativeElement as HTMLElement, auth, testimonials, labels };
}

describe('DashboardPageComponent', () => {
  it('mientras no se sabe el rol, dice que está cargando, anunciado a lectores de pantalla', async () => {
    const { root } = await setup({ role: null, syncPending: true });

    const state = root.querySelector('.layout__state');
    expect(state?.getAttribute('aria-live')).toBe('polite');
    expect(state?.textContent).toContain('Cargando tu panel');
  });

  it('si el sync termina sin rol, explica que no se pudo cargar y deja reintentar', async () => {
    const { root } = await setup({ role: null });

    expect(root.querySelector('[role="alert"]')?.textContent).toContain('No pudimos cargar tu panel');
    expect(root.querySelector('.layout__retry')).not.toBeNull();
  });

  it.each([
    ['odontologist', ['Inicio', 'Agenda', 'Pacientes', 'Finanzas'], 'Odontólogo'],
    ['admin', ['Inicio', 'Doctores', 'Comentarios'], 'Administrador'],
    ['patient', ['Inicio', 'Citas', 'Tratamientos', 'Pagos', 'Mis datos'], 'Paciente'],
  ] as const)('con rol %s, el menú lateral y la barra inferior tienen los mismos destinos', async (role, items, label) => {
    const { root, labels } = await setup({ role });

    expect(labels('.sidebar__nav:not(.sidebar__nav--secondary) .sidebar__link')).toEqual(items);
    expect(labels('.bottom-nav__item')).toEqual(items);
    expect(root.querySelector('.bottom-nav')?.getAttribute('style')).toContain(`--nav-count: ${items.length}`);
    expect(root.querySelector('.sidebar__user-role')?.textContent).toContain(label);
    expect(root.querySelector('.sidebar__user-name')?.textContent).toContain('Ana Pérez');
  });

  it('Configuración del doctor va aparte, abajo en el menú lateral (no en la barra inferior)', async () => {
    const { labels } = await setup();

    expect(labels('.sidebar__nav--secondary .sidebar__link')).toEqual(['Configuración']);
    expect(labels('.bottom-nav__item')).not.toContain('Configuración');
  });

  it('marca la sección donde está, también en la barra inferior', async () => {
    const { root } = await setup({ url: '/dashboard/agenda' });

    const current = [...root.querySelectorAll('.bottom-nav__item[aria-current="page"] .bottom-nav__label')].map((a) =>
      a.textContent?.trim(),
    );
    expect(current).toEqual(['Agenda']);
    expect(root.querySelector('.bottom-nav__item--active')?.textContent).toContain('Agenda');
    // Inicio solo se marca en /dashboard.
    expect(root.querySelector('.sidebar__link[aria-current="page"]')?.textContent).toContain('Agenda');
  });

  it('las pantallas de sección llevan el margen de página; el inicio arma el suyo', async () => {
    const home = await setup();
    expect(home.root.querySelector('.layout__content')?.classList).not.toContain('page');
    TestBed.resetTestingModule();

    const section = await setup({ url: '/dashboard/agenda' });
    expect(section.root.querySelector('.layout__content')?.classList).toContain('page');
  });

  it('al admin le muestra cuántos comentarios hay por revisar', async () => {
    const { root, testimonials } = await setup({ role: 'admin', pendingTestimonials: 3 });

    expect(testimonials.refreshPendingCount).toHaveBeenCalled();
    expect(root.querySelector('.bottom-nav .nav-badge')?.textContent?.replace(/\s+/g, ' ').trim()).toBe('3 por revisar');
  });

  it('el doctor y el paciente no piden la cuenta de comentarios', async () => {
    const { testimonials } = await setup({ role: 'patient' });

    expect(testimonials.refreshPendingCount).not.toHaveBeenCalled();
  });

  describe('menú de la cuenta (celular)', () => {
    it('el avatar lo abre con el nombre, el rol, Configuración y Cerrar sesión', async () => {
      const { root, harness, labels } = await setup();
      const trigger = root.querySelector<HTMLButtonElement>('.account__trigger')!;
      expect(trigger.getAttribute('aria-expanded')).toBe('false');

      trigger.click();
      harness.detectChanges();

      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(root.querySelector('.account__who')?.textContent).toContain('Ana Pérez');
      expect(labels('.account__item')).toEqual(['settings Configuración', 'logout Cerrar sesión']);
    });

    it('el paciente no tiene Configuración', async () => {
      const { root, harness, labels } = await setup({ role: 'patient' });

      root.querySelector<HTMLButtonElement>('.account__trigger')!.click();
      harness.detectChanges();

      expect(labels('.account__item')).toEqual(['logout Cerrar sesión']);
    });

    it('se cierra con Escape, tocando afuera o al navegar', async () => {
      const { root, harness } = await setup();
      const open = () => {
        root.querySelector<HTMLButtonElement>('.account__trigger')!.click();
        harness.detectChanges();
      };

      open();
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      harness.detectChanges();
      expect(root.querySelector('.account__menu')).toBeNull();

      open();
      root.querySelector<HTMLElement>('.account__menu')!.click();
      harness.detectChanges();
      expect(root.querySelector('.account__menu')).not.toBeNull();
      document.body.click();
      harness.detectChanges();
      expect(root.querySelector('.account__menu')).toBeNull();

      open();
      await harness.navigateByUrl('/dashboard/agenda');
      harness.detectChanges();
      expect(root.querySelector('.account__menu')).toBeNull();
    });
  });

  describe('app instalable', () => {
    it('en Inicio aparece la tarjeta para instalar la app y activar avisos, con el rol', async () => {
      const { harness } = await setup({ role: 'patient' });

      const card = harness.fixture.debugElement.query(By.directive(PwaSetupCardStub));
      expect((card.componentInstance as PwaSetupCardStub).role()).toBe('patient');
    });

    it('en una sección no hay tarjeta', async () => {
      const { root } = await setup({ url: '/dashboard/agenda' });

      expect(root.querySelector('app-pwa-setup-card')).toBeNull();
    });

    it('al volver a Inicio desde una sección, la tarjeta vuelve', async () => {
      const { root, harness } = await setup({ url: '/dashboard/agenda' });

      await harness.navigateByUrl('/dashboard');
      harness.detectChanges();

      expect(root.querySelector('app-pwa-setup-card')).not.toBeNull();
    });

    it('en el pie del menú lateral, Notificaciones e Instalar app van justo antes de Cerrar sesión', async () => {
      const { root } = await setup();

      const actions = root.querySelector('.sidebar__footer app-pwa-sidebar-actions');
      expect(actions).not.toBeNull();
      expect(actions?.nextElementSibling?.classList.contains('sidebar__logout')).toBe(true);
    });

    it('en el menú de la cuenta del celular van como ítems de menú, y tocarlos lo cierra', async () => {
      const { root, harness } = await setup();
      root.querySelector<HTMLButtonElement>('.account__trigger')!.click();
      harness.detectChanges();

      const inMenu = harness.fixture.debugElement
        .queryAll(By.directive(PwaSidebarActionsStub))
        .find((el) => (el.componentInstance as PwaSidebarActionsStub).variant() === 'menu');
      expect(inMenu?.nativeElement.closest('.account__menu')).not.toBeNull();

      (inMenu!.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.pwa-row')!.click();
      harness.detectChanges();

      expect(root.querySelector('.account__menu')).toBeNull();
    });
  });

  it('sin foto muestra las iniciales sin el "Dr."; con foto, la foto', async () => {
    const initials = await setup({ displayName: 'Dra. Lucía Mamani' });
    expect(initials.root.querySelector('.account__avatar--initials')?.textContent?.trim()).toBe('LM');
    TestBed.resetTestingModule();

    const photo = await setup({ photoURL: 'https://example.com/foto.jpg' });
    expect(photo.root.querySelector('img.account__avatar')?.getAttribute('src')).toBe('https://example.com/foto.jpg');
  });

  it('monta el asistente virtual en el panel', async () => {
    const { root } = await setup();

    expect(root.querySelector('app-chat-widget')?.textContent).toContain('asistente');
  });

  it('cerrar sesión desloguea y lleva al ingreso', async () => {
    const { root, auth, harness } = await setup();

    root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
    await harness.fixture.whenStable();

    expect(auth.logout).toHaveBeenCalled();
    expect(TestBed.inject(Router).url).toBe('/auth/login');
  });
});
