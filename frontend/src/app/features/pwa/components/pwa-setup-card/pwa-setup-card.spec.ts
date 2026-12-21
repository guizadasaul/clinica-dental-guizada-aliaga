import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaSetupCardComponent, PWA_CARD_DISMISSED_KEY } from './pwa-setup-card';
import {
  PushNotificationsService,
  type PushStatus,
} from '../../services/push-notifications.service';
import { PwaInstallService } from '../../services/pwa-install.service';
import { ScrollLockService } from '../../../../shared/services/scroll-lock.service';

function setup(
  status: PushStatus,
  options: { role?: 'odontologist' | 'patient' | 'admin'; canPrompt?: boolean } = {},
) {
  const state = signal<PushStatus>(status);
  const push = {
    status: state,
    busy: signal(false),
    enable: vi.fn(async (): Promise<PushStatus> => 'on'),
    disable: vi.fn(),
    sendTest: vi.fn(),
  };
  const canPromptInstall = signal(options.canPrompt ?? false);
  const install = {
    isIos: status === 'needs-install',
    canPromptInstall,
    needsManualInstall: signal(status === 'needs-install'),
    canInstall: computed(() => canPromptInstall()),
    promptInstall: vi.fn(async () => true),
  };
  TestBed.configureTestingModule({
    imports: [PwaSetupCardComponent],
    providers: [
      { provide: PushNotificationsService, useValue: push },
      { provide: PwaInstallService, useValue: install },
      { provide: ScrollLockService, useValue: { lock: vi.fn(), unlock: vi.fn() } },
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
  return { fixture, root, push, install, state, button };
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

  it('si la persona bloquea el permiso, dice dónde volver a activarlos', async () => {
    const { fixture, root, push, button } = setup('off');
    push.enable.mockResolvedValue('blocked');

    button('Activar avisos')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.textContent).toContain('Los avisos quedaron bloqueados');
  });

  it('si el permiso queda sin respuesta, la tarjeta sigue ofreciéndolo', async () => {
    const { fixture, root, push, button } = setup('off');
    push.enable.mockResolvedValue('off');

    button('Activar avisos')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(root.textContent).toContain('Activa los avisos');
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

  it('en el iPhone sin instalar explica que hay que instalarla y muestra cómo', () => {
    const { fixture, root, button } = setup('needs-install');

    expect(root.querySelector('h2')?.textContent).toContain('Instala la app para recibir avisos');
    button('Cómo instalarla')!.click();
    fixture.detectChanges();

    expect(root.querySelector('app-pwa-sheet')?.textContent).toContain('Agregar a inicio');

    root.querySelector<HTMLButtonElement>('app-pwa-sheet .sheet__primary')!.click();
    fixture.detectChanges();
    expect(root.querySelector('app-pwa-sheet')).toBeNull();
  });

  it.each(['on', 'blocked', 'unavailable'] as const)(
    'con los avisos %s no ocupa lugar en Inicio',
    (status) => {
      expect(setup(status).root.querySelector('.card')).toBeNull();
    },
  );
});
