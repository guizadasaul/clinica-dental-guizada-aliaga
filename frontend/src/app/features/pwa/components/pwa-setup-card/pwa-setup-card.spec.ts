import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSetupCardComponent, PWA_CARD_DISMISSED_KEY } from './pwa-setup-card';
import {
  PushNotificationsService,
  type PushFailure,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { PwaSheetService } from '../../services/pwa-sheet.service';

function setup(
  status: PushStatus,
  options: {
    role?: 'odontologist' | 'patient' | 'admin';
    canPrompt?: boolean;
    computer?: boolean;
  } = {},
) {
  const state = signal<PushStatus>(status);
  const push = {
    status: state,
    busy: signal(false),
    failure: signal<PushFailure | null>(null),
    enable: vi.fn(async (): Promise<PushStatus> => 'on'),
    disable: vi.fn(),
    sendTest: vi.fn(),
  };
  const canPromptInstall = signal(options.canPrompt ?? false);
  const install = {
    isIos: status === 'needs-install',
    deviceName: status === 'needs-install' ? 'iPhone' : 'celular',
    isHandheld: !options.computer,
    isStandalone: signal(false),
    canPromptInstall,
    needsManualInstall: signal(status === 'needs-install'),
    promptInstall: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({
    imports: [PwaSetupCardComponent],
    providers: [
      { provide: PushNotificationsService, useValue: push },
      { provide: PwaInstallService, useValue: install },
    ],
  });
  const fixture = TestBed.createComponent(PwaSetupCardComponent);
  fixture.componentRef.setInput('role', options.role ?? 'patient');
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) =>
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find((b) =>
      b.textContent?.includes(text),
    );
  const sheet = TestBed.inject(PwaSheetService);
  return { fixture, root, push, install, state, sheet, button };
}

describe('PwaSetupCardComponent', () => {
  beforeEach(() => localStorage.clear());

  it.each([
    ['odontologist', 'cada reserva y de cada pago con QR'],
    ['patient', 'Te recordamos tus citas'],
    ['admin', 'comentario por aprobar'],
  ] as const)('ofrece activar avisos con lo que le sirve a %s', (role, benefit) => {
    const { root, button } = setup('off', { role });

    expect(root.querySelector('h2')?.textContent).toContain('Activa los avisos');
    expect(root.textContent).toContain(benefit);
    expect(button('Activar avisos')).toBeDefined();
    expect(button('Instalar app')).toBeUndefined();
  });

  it('activar pide el permiso recién al tocar y confirma en la misma tarjeta', async () => {
    const { fixture, root, push, button } = setup('off');
    expect(push.enable).not.toHaveBeenCalled();

    button('Activar avisos')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(push.enable).toHaveBeenCalledTimes(1);
    expect(root.querySelector('output')?.textContent).toContain(
      'Listo, te avisaremos en este dispositivo.',
    );
  });

  it.each([
    ['odontologist', 'Puedes activarlos en Mi perfil, en Notificaciones.'],
    ['patient', 'Puedes activarlos en Mis datos, en Notificaciones.'],
    ['admin', 'Puedes activarlos en Mi perfil, en Notificaciones.'],
  ] as const)(
    'si la persona bloquea el permiso, a %s le dice dónde volver a activarlos',
    async (role, place) => {
      const { fixture, root, push, button } = setup('off', { role });
      push.enable.mockResolvedValue('blocked');

      button('Activar avisos')!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      const text = root.querySelector('output')?.textContent?.replace(/\s+/g, ' ').trim();
      expect(text).toContain('Los avisos quedaron bloqueados');
      expect(text).toContain(place);
    },
  );

  it('si el permiso queda sin respuesta, la tarjeta sigue ofreciéndolo', async () => {
    const { fixture, root, push, button } = setup('off');
    push.enable.mockResolvedValue('off');

    button('Activar avisos')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.textContent).toContain('Activa los avisos');
  });

  it('si no se pudieron activar, lo dice en la tarjeta y se puede repetir', async () => {
    const { fixture, root, push, button } = setup('off');
    push.enable.mockImplementation(async () => {
      push.failure.set('enable');
      return 'off';
    });

    button('Activar avisos')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.querySelector('[role="alert"]')?.textContent).toContain('No se pudieron activar');
    expect(button('Activar avisos')?.disabled).toBe(false);
  });

  it('cerrar la confirmación no la vuelve a mostrar', async () => {
    const { fixture, root, state, button } = setup('off');
    button('Activar avisos')!.click();
    await fixture.whenStable();
    state.set('on');
    fixture.detectChanges();

    root.querySelector<HTMLButtonElement>('[aria-label="Cerrar"]')!.click();
    fixture.detectChanges();

    expect(root.querySelector('.card')).toBeNull();
  });

  it('mientras se activa, el botón no se puede tocar dos veces', () => {
    const { fixture, push, button } = setup('off');
    push.busy.set(true);
    fixture.detectChanges();

    expect(button('Activando…')?.disabled).toBe(true);
  });

  it('en Android también ofrece instalar la app', () => {
    const { install, button } = setup('off', { canPrompt: true });

    button('Instalar app')!.click();

    expect(install.promptInstall).toHaveBeenCalled();
  });

  it('en el navegador de la computadora no aparece', () => {
    const { root } = setup('off', { computer: true, canPrompt: true });

    expect(root.textContent?.trim()).toBe('');
  });

  it('«Ahora no» la oculta en este dispositivo', () => {
    const { fixture, root, button } = setup('off');

    button('Ahora no')!.click();
    fixture.detectChanges();

    expect(root.querySelector('.card')).toBeNull();
    expect(localStorage.getItem(PWA_CARD_DISMISSED_KEY)).toBe('1');
  });

  it('si ya dijo «Ahora no» antes, no aparece', () => {
    localStorage.setItem(PWA_CARD_DISMISSED_KEY, '1');

    expect(setup('off').root.querySelector('.card')).toBeNull();
  });

  it('en el iPhone sin instalar explica que hay que instalarla y abre los pasos', () => {
    const { root, sheet, button } = setup('needs-install');

    expect(root.querySelector('h2')?.textContent).toContain('Instala la app para recibir avisos');
    expect(root.textContent).toContain('En el iPhone, los avisos llegan solo a la app instalada');
    button('Cómo instalarla')!.click();

    expect(sheet.mode()).toBe('install');
  });

  it.each(['checking', 'on', 'blocked', 'unavailable', 'needs-update'] as const)(
    'con los avisos %s no ocupa lugar en Inicio',
    (status) => {
      expect(setup(status).root.querySelector('.card')).toBeNull();
    },
  );
});
