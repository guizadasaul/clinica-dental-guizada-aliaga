import { DOCUMENT } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { PwaInstallService } from './pwa-install.service';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

interface FakeWindowOptions {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
  displayModeStandalone?: boolean;
}

function fakeWindow(options: FakeWindowOptions = {}) {
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  const displayMode = new EventTarget() as EventTarget & { matches: boolean };
  displayMode.matches = options.displayModeStandalone ?? false;
  win['navigator'] = {
    userAgent: options.userAgent ?? ANDROID,
    maxTouchPoints: options.maxTouchPoints ?? 0,
    standalone: options.standalone,
  };
  win['matchMedia'] = () => displayMode;
  return { win, displayMode };
}

function setup(options: FakeWindowOptions = {}) {
  const { win, displayMode } = fakeWindow(options);
  TestBed.configureTestingModule({
    providers: [{ provide: DOCUMENT, useValue: { defaultView: win } }],
  });
  const service = TestBed.inject(PwaInstallService);
  return { service, win, displayMode };
}

function installPrompt(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string }>;
  };
  event.prompt = vi.fn().mockResolvedValue(undefined);
  event.userChoice = Promise.resolve({ outcome });
  return event;
}

describe('PwaInstallService', () => {
  it('en Android ofrece instalar cuando Chrome avisa, y frena la barrita automática', () => {
    const { service, win } = setup();

    const event = installPrompt('accepted');
    win.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(service.canPromptInstall()).toBe(true);
    expect(service.needsManualInstall()).toBe(false);
  });

  it('instalar abre la ventana del navegador una sola vez y dice si la aceptó', async () => {
    const { service, win } = setup();
    const event = installPrompt('accepted');
    win.dispatchEvent(event);

    await expect(service.promptInstall()).resolves.toBe(true);
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(service.canPromptInstall()).toBe(false);
    await expect(service.promptInstall()).resolves.toBe(false);
  });

  it('si la rechaza devuelve false', async () => {
    const { service, win } = setup();
    win.dispatchEvent(installPrompt('dismissed'));

    await expect(service.promptInstall()).resolves.toBe(false);
  });

  it('al instalarse deja de ofrecerlo', () => {
    const { service, win } = setup();
    win.dispatchEvent(installPrompt('accepted'));

    win.dispatchEvent(new Event('appinstalled'));

    expect(service.canPromptInstall()).toBe(false);
  });

  it('iPhone en Safari: hay que instalar a mano', () => {
    const { service } = setup({ userAgent: IPHONE, maxTouchPoints: 5 });

    expect(service.isIos).toBe(true);
    expect(service.needsManualInstall()).toBe(true);
  });

  it('el iPad que se presenta como Mac se reconoce por la pantalla táctil', () => {
    expect(setup({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }).service.isIos).toBe(true);
  });

  it('una Mac de verdad no es iOS', () => {
    expect(setup({ userAgent: IPAD_AS_MAC, maxTouchPoints: 0 }).service.isIos).toBe(false);
  });

  it.each([
    ['un iPhone', { userAgent: IPHONE, maxTouchPoints: 5 }, true],
    ['un iPad', { userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }, true],
    ['un Android', { userAgent: ANDROID }, true],
    ['una Mac', { userAgent: IPAD_AS_MAC }, false],
    ['una computadora con Windows', { userAgent: WINDOWS, maxTouchPoints: 10 }, false],
  ])('reconoce si es celular o tablet: %s', (_device, options, expected) => {
    expect(setup(options).service.isHandheld).toBe(expected);
  });

  it('la app instalada en el iPhone ya no pide instalar', () => {
    const { service } = setup({ userAgent: IPHONE, maxTouchPoints: 5, standalone: true });

    expect(service.isStandalone()).toBe(true);
    expect(service.needsManualInstall()).toBe(false);
  });

  it('dice con qué navegador se entró y cómo llamar al aparato', () => {
    const chromeIos =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0 Mobile/15E148 Safari/604.1';
    const iphone = setup({ userAgent: chromeIos, maxTouchPoints: 5 }).service;
    expect([iphone.browser, iphone.deviceName]).toEqual(['chrome', 'iPhone']);
    TestBed.resetTestingModule();

    const ipad = setup({ userAgent: IPAD_AS_MAC, maxTouchPoints: 5 }).service;
    expect([ipad.browser, ipad.deviceName]).toEqual(['safari', 'iPad']);
    TestBed.resetTestingModule();

    const android = setup({ userAgent: ANDROID }).service;
    expect([android.browser, android.deviceName]).toEqual(['chrome', 'celular']);
  });

  it('se entera si la app pasa a abrirse instalada', () => {
    const { service, displayMode } = setup();
    expect(service.isStandalone()).toBe(false);

    displayMode.matches = true;
    displayMode.dispatchEvent(new Event('change'));

    expect(service.isStandalone()).toBe(true);
  });

  it('sin ventana (prerender) no rompe', () => {
    TestBed.configureTestingModule({
      providers: [{ provide: DOCUMENT, useValue: { defaultView: null } }],
    });
    const service = TestBed.inject(PwaInstallService);

    expect(service.isIos).toBe(false);
    expect(service.isHandheld).toBe(false);
    expect(service.isStandalone()).toBe(false);
  });
});
