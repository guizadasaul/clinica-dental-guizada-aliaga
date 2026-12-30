import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { AuthService } from '../../../../auth/application/auth.service';
import { PushNotificationsService } from '../../../pwa/services/push-notifications.service';
import { PwaInstallService } from '../../../pwa/services/pwa-install.service';
import { PwaSheetService } from '../../../pwa/services/pwa-sheet.service';
import { WhatsappAssistantService } from '../../../settings/services/whatsapp-assistant.service';
import { AdminProfileComponent } from './admin-profile';

interface SetupOptions {
  email?: string | null;
  /** El navegador de una computadora, no el celular. */
  computer?: boolean;
}

function setup({ email = 'admin@example.com', computer = false }: SetupOptions = {}) {
  const auth = {
    currentUser: signal({ displayName: 'Ana Prueba', email, role: 'admin' }),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  const install = {
    isIos: false,
    isHandheld: !computer,
    isStandalone: signal(false),
    canPromptInstall: signal(true),
    needsManualInstall: signal(false),
    promptInstall: vi.fn(async () => true),
  };
  const router = { navigate: vi.fn().mockResolvedValue(true) };
  const whatsapp = {
    getStatus: vi.fn(() => of({ enabled: true, link: null })),
    requestCode: vi.fn(),
    unlink: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [AdminProfileComponent],
    providers: [
      { provide: AuthService, useValue: auth },
      { provide: Router, useValue: router },
      { provide: PushNotificationsService, useValue: { status: signal('off'), busy: signal(false), receivesHere: () => false } },
      { provide: PwaInstallService, useValue: install },
      { provide: WhatsappAssistantService, useValue: whatsapp },
    ],
  });
  const fixture = TestBed.createComponent(AdminProfileComponent);
  fixture.detectChanges();
  return { fixture, root: fixture.nativeElement as HTMLElement, auth, install, router, whatsapp };
}

describe('AdminProfileComponent', () => {
  it('dice quién es y con qué correo entra', () => {
    const { root } = setup();

    expect(root.querySelector('h1')?.textContent).toContain('Mi perfil: Ana Prueba');
    expect(root.querySelector('app-doctor-card')?.textContent).toContain('Administrador');
    expect(root.querySelector('.account__value')?.textContent).toContain('admin@example.com');
  });

  it('sin correo en la sesión no deja una fila vacía', () => {
    expect(setup({ email: null }).root.querySelector('.account__rows')).toBeNull();
  });

  it('ofrece vincular su WhatsApp, con los textos del administrador, entre su cuenta y la app', async () => {
    const { fixture, root, whatsapp } = setup();
    await fixture.whenStable();
    fixture.detectChanges();

    const section = root.querySelector('app-whatsapp-assistant-section')!;
    expect(whatsapp.getStatus).toHaveBeenCalledTimes(1);
    expect(section.querySelector('h2')?.textContent).toContain('Asistente por WhatsApp');
    expect(section.textContent).toContain('los cobros y los reportes de la clínica');
    expect(section.textContent).toContain('Por ahí solo consultas');
    expect(section.textContent).not.toContain('tus pacientes');
    expect(section.querySelector('[data-action="link"]')?.textContent?.trim()).toBe(
      'Vincular mi WhatsApp',
    );
    // El mismo orden que en el perfil del doctor.
    const order = [...root.querySelectorAll('.profile__sections > *')].map((el) =>
      el.tagName.toLowerCase(),
    );
    expect(order).toEqual([
      'section',
      'app-whatsapp-assistant-section',
      'app-pwa-device-section',
      'div',
    ]);
  });

  it('en el celular instala la app y abre las notificaciones desde aquí', async () => {
    const { fixture, root, install } = setup();
    const button = (row: string) =>
      root.querySelector<HTMLButtonElement>(`[data-row="${row}"] button`)!;

    button('install').click();
    await fixture.whenStable();
    expect(install.promptInstall).toHaveBeenCalledTimes(1);

    button('notifications').click();
    const sheet = TestBed.inject(PwaSheetService);
    expect(sheet.mode()).toBe('notifications');
    sheet.close();
    expect(root.textContent).toContain('comentario por aprobar');
  });

  it('en el navegador de la computadora no habla de instalar la app ni de notificaciones', () => {
    expect(setup({ computer: true }).root.textContent).not.toMatch(/Instal|Notificaciones/);
  });

  it('«Cerrar sesión» cierra la sesión y lleva al ingreso', async () => {
    const { fixture, root, auth, router } = setup();

    root.querySelector<HTMLButtonElement>('.profile__logout')!.click();
    await fixture.whenStable();

    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.navigate).toHaveBeenCalledWith(['/auth/login']);
  });
});
