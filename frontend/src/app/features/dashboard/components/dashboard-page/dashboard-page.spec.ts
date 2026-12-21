import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { DashboardPageComponent } from './dashboard-page';
import { AuthService } from '../../../../auth/application/auth.service';
import { LogoComponent } from '../../../../shared/ui/logo/logo';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';

@Component({ selector: 'app-patient-dashboard', standalone: true, template: 'panel paciente' })
class PatientDashboardStub {
  readonly activeNav = input('home');
  readonly navChange = output<string>();
}
@Component({ selector: 'app-doctor-dashboard', standalone: true, template: 'panel doctor' })
class DoctorDashboardStub {
  readonly activeNav = input('home');
  readonly navChange = output<string>();
}
@Component({ selector: 'app-admin-dashboard', standalone: true, template: 'panel admin' })
class AdminDashboardStub {
  readonly activeNav = input('home');
  readonly navChange = output<string>();
}

@Component({ selector: 'app-chat-widget', standalone: true, template: 'asistente' })
class ChatWidgetStub {}

@Component({ selector: 'app-update-banner', standalone: true, template: '' })
class UpdateBannerStub {}

@Component({ selector: 'app-pwa-setup-card', standalone: true, template: 'tarjeta app' })
class PwaSetupCardStub {
  readonly role = input<string>();
}

@Component({ selector: 'app-pwa-sidebar-actions', standalone: true, template: '' })
class PwaSidebarActionsStub {}

type Role = 'patient' | 'odontologist' | 'admin';

function setup(
  user: { role: Role; displayName?: string | null; photoURL?: string | null } | null,
  query: Record<string, string> = {},
) {
  const auth = { currentUser: signal(user), logout: vi.fn().mockResolvedValue(undefined) };
  const router = { navigate: vi.fn().mockResolvedValue(true) };
  const route = { snapshot: { queryParamMap: convertToParamMap(query) } };
  const push = { forgetDevice: vi.fn().mockResolvedValue(undefined) };
  TestBed.configureTestingModule({
    imports: [DashboardPageComponent],
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: Router, useValue: router },
      { provide: ActivatedRoute, useValue: route },
      { provide: PushNotificationsService, useValue: push },
    ],
  });
  TestBed.overrideComponent(DashboardPageComponent, {
    set: {
      imports: [
        PatientDashboardStub,
        DoctorDashboardStub,
        AdminDashboardStub,
        LogoComponent,
        ChatWidgetStub,
        UpdateBannerStub,
        PwaSetupCardStub,
        PwaSidebarActionsStub,
      ],
    },
  });
  const fixture = TestBed.createComponent(DashboardPageComponent);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const navLabels = () =>
    Array.from(root.querySelectorAll('.sidebar__link')).map((b) => b.textContent?.trim());
  return { fixture, root, auth, router, route, push, navLabels };
}

const activeLabel = (root: HTMLElement) =>
  root.querySelector('.sidebar__link--active')?.textContent?.trim();

describe('DashboardPageComponent', () => {
  it('mientras no se sabe el rol, muestra "cargando" anunciado a lectores de pantalla', () => {
    const { root } = setup(null);

    const loading = root.querySelector('.layout__loading');
    expect(loading?.getAttribute('aria-live')).toBe('polite');
    expect(root.textContent).toContain('Usuario');
  });

  it.each([
    ['patient', 'panel paciente', 'Paciente', 'Mis Citas'],
    ['odontologist', 'panel doctor', 'Odontólogo', 'Agenda'],
    ['admin', 'panel admin', 'Administrador', 'Doctores'],
  ] as const)(
    'con rol %s muestra su panel, su etiqueta y su menú',
    (role, panel, label, navItem) => {
      const { root, navLabels } = setup({ role, displayName: 'Ana Pérez' });

      expect(root.textContent).toContain(panel);
      expect(root.textContent).toContain(label);
      expect(root.textContent).toContain('Ana');
      expect(navLabels().join(' ')).toContain(navItem);
    },
  );

  it('monta el asistente virtual en el panel', () => {
    const { root } = setup({ role: 'patient' });

    expect(root.querySelector('app-chat-widget')).not.toBeNull();
  });

  it('elegir una sección del menú la marca activa, se la pasa al panel y cierra el menú mobile', () => {
    const { fixture, root } = setup({ role: 'odontologist' });
    root.querySelector<HTMLButtonElement>('.topbar__menu-btn')!.click();
    fixture.detectChanges();
    expect(root.querySelector('.layout__overlay')).not.toBeNull();

    const agenda = Array.from(root.querySelectorAll<HTMLButtonElement>('.sidebar__link')).find(
      (b) => b.textContent?.includes('Agenda'),
    )!;
    agenda.click();
    fixture.detectChanges();

    expect(agenda.classList).toContain('sidebar__link--active');
    expect(
      fixture.debugElement.query(By.directive(DoctorDashboardStub)).componentInstance.activeNav(),
    ).toBe('schedule');
    expect(root.querySelector('.layout__overlay')).toBeNull();
  });

  // CLI-187: los reportes son solo del administrador.
  it('el menú del doctor no tiene Reportes y el del administrador sí', () => {
    const labels = (role: 'odontologist' | 'admin') => {
      const { fixture } = setup({ role });
      return [...(fixture.nativeElement as HTMLElement).querySelectorAll('.sidebar__link')].map(
        (l) => l.textContent?.trim() ?? '',
      );
    };

    expect(labels('odontologist').some((l) => l.includes('Reportes'))).toBe(false);
    TestBed.resetTestingModule();
    expect(labels('admin').some((l) => l.includes('Reportes'))).toBe(true);
  });

  it('el panel puede pedir cambiar de sección', () => {
    const { fixture } = setup({ role: 'admin' });
    const panel = fixture.debugElement.query(By.directive(AdminDashboardStub))
      .componentInstance as AdminDashboardStub;

    panel.navChange.emit('reports');
    fixture.detectChanges();

    expect(panel.activeNav()).toBe('reports');
  });

  it('el fondo oscuro del menú mobile lo cierra con click o con Escape', () => {
    const { fixture, root } = setup({ role: 'patient' });
    const open = () => {
      root.querySelector<HTMLButtonElement>('.topbar__menu-btn')!.click();
      fixture.detectChanges();
    };

    open();
    root.querySelector<HTMLElement>('.layout__overlay')!.click();
    fixture.detectChanges();
    expect(root.querySelector('.layout__overlay')).toBeNull();

    open();
    root
      .querySelector('.layout__overlay')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(root.querySelector('.layout__overlay')).toBeNull();

    open();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(root.querySelector('.layout__overlay')).toBeNull();
  });

  it('muestra la foto del usuario si tiene', () => {
    const { root } = setup({ role: 'patient', photoURL: 'https://foto/ana.png' });

    expect(root.querySelector('.sidebar__avatar')?.getAttribute('src')).toBe(
      'https://foto/ana.png',
    );
  });

  it('cerrar sesión desloguea y lleva al login', async () => {
    const { root, auth, router } = setup({ role: 'patient' });

    root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(auth.logout).toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login']);
  });

  it('al cerrar sesión, el dispositivo deja de recibir avisos antes de perder el token', async () => {
    const { root, auth, push } = setup({ role: 'patient' });
    const order: string[] = [];
    push.forgetDevice.mockImplementation(async () => {
      order.push('avisos');
    });
    auth.logout.mockImplementation(async () => {
      order.push('logout');
    });

    root.querySelector<HTMLButtonElement>('.sidebar__logout')!.click();
    await vi.waitFor(() => expect(auth.logout).toHaveBeenCalled());

    expect(order).toEqual(['avisos', 'logout']);
  });

  describe('app instalable', () => {
    it('la tarjeta de instalar y activar avisos va solo en Inicio, con el rol', () => {
      const { fixture, root } = setup({ role: 'odontologist' });

      const card = fixture.debugElement.query(By.directive(PwaSetupCardStub));
      expect(card.componentInstance.role()).toBe('odontologist');

      root.querySelectorAll<HTMLButtonElement>('.sidebar__link')[1].click();
      fixture.detectChanges();
      expect(root.textContent).not.toContain('tarjeta app');
    });

    it('mientras no se sabe el rol no muestra la tarjeta', () => {
      const { root } = setup(null);

      expect(root.textContent).not.toContain('tarjeta app');
    });

    it('las filas de notificaciones e instalar van en el pie del menú', () => {
      const { root } = setup({ role: 'admin' });

      expect(root.querySelector('.sidebar__footer app-pwa-sidebar-actions')).not.toBeNull();
    });
  });

  describe('enlace directo a una sección (?seccion=, lo usan los avisos push)', () => {
    it('abre la sección pedida y la quita de la URL sin sumar una entrada al historial', () => {
      const { fixture, root, router, route } = setup(
        { role: 'odontologist' },
        { seccion: 'schedule' },
      );
      fixture.detectChanges();

      expect(activeLabel(root)).toContain('Agenda');
      expect(router.navigate).toHaveBeenCalledWith([], {
        relativeTo: route,
        queryParams: { seccion: null },
        queryParamsHandling: 'merge',
        replaceUrl: true,
      });
    });

    it('una sección que no existe en el menú de ese rol deja Inicio', () => {
      const { fixture, root, router } = setup({ role: 'patient' }, { seccion: 'finances' });
      fixture.detectChanges();

      expect(activeLabel(root)).toContain('Inicio');
      expect(router.navigate).toHaveBeenCalledTimes(1);
    });

    it('espera a conocer el rol antes de elegir la sección', () => {
      const { fixture, root, auth, router } = setup(null, { seccion: 'testimonials' });
      fixture.detectChanges();
      expect(router.navigate).not.toHaveBeenCalled();

      auth.currentUser.set({ role: 'admin' });
      fixture.detectChanges();

      expect(activeLabel(root)).toContain('Comentarios');
      expect(router.navigate).toHaveBeenCalledTimes(1);
    });

    it('sin ?seccion= no toca la URL', () => {
      const { fixture, router } = setup({ role: 'admin' });
      fixture.detectChanges();

      expect(router.navigate).not.toHaveBeenCalled();
    });
  });

  describe('color de la barra del navegador', () => {
    let meta: HTMLMetaElement;

    beforeEach(() => {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      meta.content = '#fff9ed';
      document.head.appendChild(meta);
    });

    afterEach(() => meta.remove());

    it('usa el negro del panel mientras se lo ve y devuelve el crema al salir', () => {
      const { fixture } = setup({ role: 'patient' });

      expect(meta.content).toBe('#000000');

      fixture.destroy();
      expect(meta.content).toBe('#fff9ed');
    });

    it('no toca la etiqueta de la app instalada (la que tiene media)', () => {
      const standalone = document.createElement('meta');
      standalone.name = 'theme-color';
      standalone.setAttribute('media', '(display-mode: standalone)');
      standalone.content = '#123456';
      document.head.prepend(standalone);

      setup({ role: 'patient' });

      expect(standalone.content).toBe('#123456');
      expect(meta.content).toBe('#000000');
      standalone.remove();
    });
  });
});
