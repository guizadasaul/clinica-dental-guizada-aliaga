import { Component, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import { DashboardPageComponent } from './dashboard-page';
import { AuthService } from '../../../../auth/application/auth.service';
import { TestimonialsService } from '../../../testimonials/services/testimonials.service';
import { ChatWidgetComponent } from '../../../chatbot/components/chat-widget/chat-widget';
import { PwaSetupCardComponent } from '../../../pwa/components/pwa-setup-card/pwa-setup-card';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';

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

type Role = 'patient' | 'odontologist' | 'admin';

interface SetupOptions {
  role?: Role | null;
  displayName?: string | null;
  photoURL?: string | null;
  /** Su teléfono; null: le falta. */
  phone?: string | null;
  pendingTestimonials?: number | null;
  /** El /auth/sync no termina nunca (sigue cargando). */
  syncPending?: boolean;
  url?: string;
  /** El guard de salida de «Mi perfil» (cambios sin guardar): false = la persona se queda. */
  canLeaveProfile?: () => boolean;
  /** Tiene los avisos activos en este dispositivo. */
  receivesPush?: boolean;
}

async function setup(options: SetupOptions = {}) {
  const role = options.role === undefined ? 'odontologist' : options.role;
  const auth = {
    currentUser: signal(
      role === null
        ? null
        : {
            role,
            displayName: options.displayName ?? 'Ana Pérez',
            photoURL: options.photoURL ?? null,
            phone: options.phone === undefined ? '+59171234567' : options.phone,
          },
    ),
    logout: vi.fn().mockResolvedValue(undefined),
    waitForSync: vi.fn(() => (options.syncPending ? new Promise<void>(() => undefined) : Promise.resolve())),
  };
  const testimonials = {
    pendingCount: signal<number | null>(options.pendingTestimonials ?? null),
    refreshPendingCount: vi.fn(),
  };
  // El de verdad pide HttpClient y SwPush; el shell solo necesita que exista.
  const pushCreated = vi.fn();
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
            {
              path: 'perfil',
              component: SectionStub,
              data: { page: true },
              canDeactivate: [() => options.canLeaveProfile?.() ?? true],
            },
          ],
        },
        { path: 'auth/login', component: SectionStub },
      ]),
      { provide: AuthService, useValue: auth },
      { provide: TestimonialsService, useValue: testimonials },
      {
        provide: PushNotificationsService,
        useFactory: () => {
          pushCreated();
          return { status: signal('unavailable'), busy: signal(false), receivesHere: () => options.receivesPush ?? false };
        },
      },
    ],
  });
  TestBed.overrideComponent(DashboardPageComponent, {
    remove: { imports: [ChatWidgetComponent, PwaSetupCardComponent] },
    add: { imports: [ChatWidgetStub, PwaSetupCardStub] },
  });
  const harness = await RouterTestingHarness.create(options.url ?? '/dashboard');
  await Promise.resolve();
  harness.detectChanges();
  const labels = (selector: string) =>
    [...(harness.fixture.nativeElement as HTMLElement).querySelectorAll(selector)].map((l) =>
      (l.querySelector('.sidebar__label, .bottom-nav__label') ?? l).textContent?.replace(/\s+/g, ' ').trim(),
    );
  const openAccount = () => {
    (harness.fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.account__trigger')!.click();
    harness.detectChanges();
  };
  return {
    harness,
    root: harness.fixture.nativeElement as HTMLElement,
    auth,
    testimonials,
    pushCreated,
    labels,
    openAccount,
  };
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
    ['odontologist', ['Inicio', 'Agenda', 'Pacientes', 'Finanzas'], 'Mi perfil'],
    ['patient', ['Inicio', 'Citas', 'Tratamientos', 'Pagos', 'Mis datos'], 'Paciente'],
  ] as const)('con rol %s, el menú lateral y la barra inferior tienen los mismos destinos', async (role, items, label) => {
    const { root, labels } = await setup({ role });

    expect(labels('.sidebar__link')).toEqual(items);
    expect(labels('.bottom-nav__item')).toEqual(items);
    expect(root.querySelector('.bottom-nav')?.getAttribute('style')).toContain(`--nav-count: ${items.length}`);
    expect(root.querySelector('.sidebar__user-role')?.textContent?.trim()).toBe(label);
    expect(root.querySelector('.sidebar__user-name')?.textContent).toContain('Ana Pérez');
  });

  it('el administrador tiene seis destinos: en el celular «Recibos» pasa al menú de la cuenta', async () => {
    const { root, labels, openAccount } = await setup({ role: 'admin' });

    expect(labels('.sidebar__link')).toEqual(['Inicio', 'Agenda', 'Doctores', 'Precios', 'Comentarios', 'Recibos']);
    expect(labels('.bottom-nav__item')).toEqual(['Inicio', 'Agenda', 'Doctores', 'Precios', 'Comentarios']);
    expect(root.querySelector('.bottom-nav')?.getAttribute('style')).toContain('--nav-count: 5');
    openAccount();
    expect(root.querySelector('a.account__item[href="/dashboard/recibos"]')).not.toBeNull();
  });

  describe('«Mi perfil» del doctor y del administrador', () => {
    it('ya no hay «Configuración» en ningún menú', async () => {
      const { root, openAccount } = await setup();
      openAccount();

      expect(root.textContent).not.toContain('Configuración');
      expect(root.querySelector('.sidebar__nav--secondary')).toBeNull();
      expect(root.querySelector('a[href="/dashboard/configuracion"]')).toBeNull();
    });

    it('su nombre, al pie del menú lateral, es el enlace a «Mi perfil»', async () => {
      const { root } = await setup({ displayName: 'Dra. Lucía Mamani' });

      const link = root.querySelector<HTMLAnchorElement>('.sidebar__footer a.sidebar__user');
      expect(link?.getAttribute('href')).toBe('/dashboard/perfil');
      expect(link?.querySelector('.sidebar__avatar-placeholder')?.textContent?.trim()).toBe('LM');
      expect(link?.querySelector('.sidebar__user-name')?.textContent?.trim()).toBe('Dra. Lucía Mamani');
      expect(link?.querySelector('.sidebar__user-role')?.textContent?.trim()).toBe('Mi perfil');
      // Fuera del perfil no está marcado.
      expect(link?.getAttribute('aria-current')).toBeNull();
      expect(link?.classList).not.toContain('sidebar__user--active');
    });

    it('estando en el perfil, el enlace queda marcado y ningún destino del menú lo está', async () => {
      const { root } = await setup({ url: '/dashboard/perfil' });

      const link = root.querySelector('.sidebar__footer a.sidebar__user');
      expect(link?.getAttribute('aria-current')).toBe('page');
      expect(link?.classList).toContain('sidebar__user--active');
      expect(root.querySelector('.sidebar__link[aria-current="page"]')).toBeNull();
      expect(root.querySelector('.bottom-nav__item[aria-current="page"]')).toBeNull();
    });

    it('el nombre del administrador también lleva a su perfil', async () => {
      const { root } = await setup({ role: 'admin' });

      expect(root.querySelector('.sidebar__footer a.sidebar__user')?.getAttribute('href')).toBe('/dashboard/perfil');
    });

    it('el nombre del paciente no es un enlace: tiene «Mis datos» en el menú', async () => {
      const { root } = await setup({ role: 'patient' });

      expect(root.querySelector('a.sidebar__user')).toBeNull();
      expect(root.querySelector('div.sidebar__user .sidebar__user-name')?.textContent).toContain('Ana Pérez');
      expect(root.querySelector('a[href="/dashboard/perfil"]')).toBeNull();
    });

    it('si cambia el nombre de la sesión (al guardarlo en el perfil), el menú muestra el nuevo', async () => {
      const { root, auth, harness, openAccount } = await setup({ displayName: 'Dr. Saul Guizada' });

      auth.currentUser.update((user) => (user ? { ...user, displayName: 'Dra. Ana Pérez' } : user));
      harness.detectChanges();
      openAccount();

      expect(root.querySelector('.sidebar__user-name')?.textContent).toContain('Dra. Ana Pérez');
      expect(root.querySelector('.sidebar__avatar-placeholder')?.textContent?.trim()).toBe('AP');
      expect(root.querySelector('.account__name')?.textContent).toContain('Dra. Ana Pérez');
    });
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
    it('al doctor el avatar le abre su nombre, el rol, «Mi perfil», la guía y «Cerrar sesión»', async () => {
      const { root, harness, labels } = await setup();
      const trigger = root.querySelector<HTMLButtonElement>('.account__trigger')!;
      expect(trigger.getAttribute('aria-expanded')).toBe('false');

      trigger.click();
      harness.detectChanges();

      expect(trigger.getAttribute('aria-expanded')).toBe('true');
      expect(root.querySelector('.account__who')?.textContent).toContain('Ana Pérez');
      expect(root.querySelector('.account__role')?.textContent).toContain('Odontólogo');
      expect(labels('.account__item')).toEqual(['person Mi perfil', 'help Guía de uso', 'logout Cerrar sesión']);
      const profile = root.querySelector<HTMLAnchorElement>('a.account__item');
      expect(profile?.getAttribute('href')).toBe('/dashboard/perfil');
      expect(profile?.getAttribute('role')).toBe('menuitem');
    });

    it('«Mi perfil» lleva al perfil y cierra el menú; estando ahí, queda marcado', async () => {
      const { root, harness, openAccount } = await setup();
      openAccount();

      root.querySelector<HTMLAnchorElement>('a.account__item')!.click();
      await harness.fixture.whenStable();
      harness.detectChanges();

      expect(TestBed.inject(Router).url).toBe('/dashboard/perfil');
      expect(root.querySelector('.account__menu')).toBeNull();

      openAccount();
      await harness.fixture.whenStable();
      harness.detectChanges();
      const profile = root.querySelector<HTMLAnchorElement>('a.account__item')!;
      expect(profile.getAttribute('aria-current')).toBe('page');
      // Ya en el perfil no hay navegación que lo cierre: lo cierra el toque.
      profile.click();
      harness.detectChanges();
      expect(root.querySelector('.account__menu')).toBeNull();
    });

    it('el paciente conserva su menú, sin «Mi perfil» (tiene «Mis datos» en la barra)', async () => {
      const { root, labels, openAccount } = await setup({ role: 'patient' });

      openAccount();

      expect(root.querySelector('.account__who')?.textContent).toContain('Paciente');
      expect(labels('.account__item')).toEqual(['help Guía de uso', 'logout Cerrar sesión']);
      expect(root.querySelector('a.account__item')?.getAttribute('href')).toBe('/dashboard/guia');
    });

    it('al administrador también le abre «Mi perfil», sin filas sueltas de la app', async () => {
      const { root, labels, openAccount } = await setup({ role: 'admin' });

      openAccount();

      expect(root.querySelector('.account__who')?.textContent).toContain('Administrador');
      expect(labels('.account__item')).toEqual([
        'person Mi perfil',
        'receipt_long Recibos',
        'logout Cerrar sesión',
      ]);
      expect(root.querySelector('a.account__item')?.getAttribute('href')).toBe('/dashboard/perfil');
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
  });

  describe('falta su teléfono', () => {
    it.each(['odontologist', 'patient'] as const)(
      'a %s se lo recuerda en Inicio, y la tarjeta de la app espera',
      async (role) => {
        const { root } = await setup({ role, phone: null });

        const card = root.querySelector('app-phone-reminder-card');
        expect(card?.textContent).toContain('Falta tu teléfono');
        expect(card?.querySelector('a')?.getAttribute('href')).toBe('/dashboard/guia?paso=telefono');
        expect(root.querySelector('app-pwa-setup-card')).toBeNull();
      },
    );

    it('al administrador no: no tiene guía', async () => {
      const { root } = await setup({ role: 'admin', phone: null });

      expect(root.querySelector('app-phone-reminder-card')).toBeNull();
      expect(root.querySelector('app-pwa-setup-card')).not.toBeNull();
    });

    it('en una sección no se le insiste', async () => {
      const { root } = await setup({ phone: null, url: '/dashboard/agenda' });

      expect(root.querySelector('app-phone-reminder-card')).toBeNull();
    });
  });

  it('sin foto muestra las iniciales sin el "Dr."; con foto, la foto', async () => {
    const initials = await setup({ displayName: 'Dra. Lucía Mamani' });
    expect(initials.root.querySelector('.account__avatar--initials')?.textContent?.trim()).toBe('LM');
    TestBed.resetTestingModule();

    const photo = await setup({ photoURL: 'https://example.com/foto.jpg' });
    expect(photo.root.querySelector('img.account__avatar')?.getAttribute('src')).toBe('https://example.com/foto.jpg');
  });

  it.each(['odontologist', 'patient', 'admin'] as const)(
    'con rol %s crea el servicio de avisos aunque la pantalla no lo muestre (para apagarlos al cerrar sesión)',
    async (role) => {
      const { pushCreated } = await setup({ role, url: '/dashboard/agenda' });

      expect(pushCreated).toHaveBeenCalledTimes(1);
    },
  );

  it('monta el asistente virtual en el panel', async () => {
    const { root } = await setup();

    expect(root.querySelector('app-chat-widget')?.textContent).toContain('asistente');
  });

  describe('cerrar sesión', () => {
    it('primero sale del panel al ingreso y después cierra la sesión', async () => {
      const { root, auth, harness } = await setup();
      const router = TestBed.inject(Router);
      let urlAtLogout = '';
      auth.logout.mockImplementation(async () => {
        urlAtLogout = router.url;
      });

      root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
      await harness.fixture.whenStable();

      expect(auth.logout).toHaveBeenCalledTimes(1);
      expect(urlAtLogout).toBe('/auth/login');
      expect(router.url).toBe('/auth/login');
    });

    it('con avisos activos aquí, primero avisa que dejarán de llegar', async () => {
      const { root, auth, harness } = await setup({ receivesPush: true });
      const press = async (selector: string) => {
        root.querySelector<HTMLButtonElement>(selector)!.click();
        await harness.fixture.whenStable();
        harness.detectChanges();
      };

      await press('.sidebar__logout');
      expect(root.querySelector('app-logout-dialog')?.textContent).toContain('dejas de recibir avisos');

      await press('.logout__stay');
      expect(root.querySelector('app-logout-dialog')).toBeNull();
      expect(auth.logout).not.toHaveBeenCalled();
      expect(TestBed.inject(Router).url).toBe('/dashboard');

      await press('.sidebar__logout');
      await press('.logout__leave');
      await harness.fixture.whenStable();
      expect(auth.logout).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(Router).url).toBe('/auth/login');
    });

    it('si la pantalla tiene cambios sin guardar y la persona se queda, la sesión sigue abierta', async () => {
      const canLeaveProfile = vi.fn(() => false);
      const { root, auth, harness, openAccount } = await setup({
        url: '/dashboard/perfil',
        canLeaveProfile,
      });

      root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
      await harness.fixture.whenStable();

      expect(canLeaveProfile).toHaveBeenCalledTimes(1);
      expect(auth.logout).not.toHaveBeenCalled();
      expect(TestBed.inject(Router).url).toBe('/dashboard/perfil');

      // Lo mismo desde el menú de la cuenta del celular.
      openAccount();
      root.querySelector<HTMLButtonElement>('.account__item--logout')!.click();
      await harness.fixture.whenStable();

      expect(canLeaveProfile).toHaveBeenCalledTimes(2);
      expect(auth.logout).not.toHaveBeenCalled();
      expect(TestBed.inject(Router).url).toBe('/dashboard/perfil');
    });

    it('si la persona acepta salir, se va al ingreso y la sesión se cierra', async () => {
      const canLeaveProfile = vi.fn(() => true);
      const { root, auth, harness } = await setup({ url: '/dashboard/perfil', canLeaveProfile });

      root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
      await harness.fixture.whenStable();

      expect(canLeaveProfile).toHaveBeenCalledTimes(1);
      expect(auth.logout).toHaveBeenCalledTimes(1);
      expect(TestBed.inject(Router).url).toBe('/auth/login');
    });
  });
});
