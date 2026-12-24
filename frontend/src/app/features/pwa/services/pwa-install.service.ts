import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { detectMobileBrowser } from '../utils/mobile-browser.util';

/** El evento que Chrome y Edge disparan cuando la app se puede instalar. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Instalar la app en la pantalla de inicio. En Android, los navegadores
 * basados en Chrome avisan cuando se puede (`beforeinstallprompt`) y muestran
 * su propia ventana; Firefox no avisa, y Chrome deja de hacerlo un tiempo si
 * la persona la cierra: ahí quedan los pasos a mano. En el iPhone nunca hay
 * ventana, en ningún navegador: solo Compartir → «Agregar a Inicio», y es la
 * única forma de recibir avisos.
 */
@Injectable({ providedIn: 'root' })
export class PwaInstallService {
  private readonly window = inject(DOCUMENT).defaultView;
  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  /** true si se está usando la app instalada (no el navegador). */
  readonly isStandalone = signal(this.detectStandalone());

  /** true cuando el navegador deja ofrecer «Instalar» con su propia ventana. */
  readonly canPromptInstall = signal(false);

  /**
   * iPhone o iPad. No hay forma de detectarlo por capacidad: el iPad con
   * iPadOS se presenta como Mac, se lo reconoce por la pantalla táctil.
   */
  readonly isIos = this.detectIos();

  /** Celular o tablet: los aparatos para los que se pensó la app instalable. */
  readonly isHandheld = this.isIos || /Android/.test(this.userAgent());

  /** Con qué navegador se entró: cada uno tiene los pasos en otro lugar. */
  readonly browser = detectMobileBrowser(this.userAgent(), this.isIos);

  /** Cómo llamar al aparato en los textos. */
  readonly deviceName = this.detectDeviceName();

  /** iPhone o iPad en el navegador: hay que instalar a mano para tener avisos. */
  readonly needsManualInstall = computed(() => this.isIos && !this.isStandalone());

  constructor() {
    const win = this.window;
    if (!win) {
      return;
    }
    const destroyRef = inject(DestroyRef);

    const onPrompt = (event: Event) => {
      // Sin la barrita automática de Chrome: el panel ofrece instalar donde
      // tiene sentido (la tarjeta de Inicio y el menú).
      event.preventDefault();
      this.deferredPrompt = event as BeforeInstallPromptEvent;
      this.canPromptInstall.set(true);
    };
    const onInstalled = () => {
      this.deferredPrompt = null;
      this.canPromptInstall.set(false);
    };
    win.addEventListener('beforeinstallprompt', onPrompt);
    win.addEventListener('appinstalled', onInstalled);

    const standalone = win.matchMedia?.('(display-mode: standalone)');
    const onDisplayMode = () => this.isStandalone.set(this.detectStandalone());
    standalone?.addEventListener('change', onDisplayMode);

    destroyRef.onDestroy(() => {
      win.removeEventListener('beforeinstallprompt', onPrompt);
      win.removeEventListener('appinstalled', onInstalled);
      standalone?.removeEventListener('change', onDisplayMode);
    });
  }

  /** Abre la ventana de instalación del navegador. true si la aceptó. */
  async promptInstall(): Promise<boolean> {
    const prompt = this.deferredPrompt;
    if (!prompt) {
      return false;
    }
    // El evento sirve una sola vez, acepte o no.
    this.deferredPrompt = null;
    this.canPromptInstall.set(false);
    await prompt.prompt();
    const choice = await prompt.userChoice;
    return choice.outcome === 'accepted';
  }

  private detectStandalone(): boolean {
    const win = this.window;
    if (!win) {
      return false;
    }
    const iosStandalone =
      (win.navigator as Navigator & { standalone?: boolean }).standalone === true;
    return iosStandalone || win.matchMedia?.('(display-mode: standalone)').matches === true;
  }

  private userAgent(): string {
    return this.window?.navigator?.userAgent ?? '';
  }

  private detectDeviceName(): 'iPhone' | 'iPad' | 'celular' {
    if (!this.isIos) {
      return 'celular';
    }
    return /iPhone|iPod/.test(this.userAgent()) ? 'iPhone' : 'iPad';
  }

  private detectIos(): boolean {
    const nav = this.window?.navigator;
    if (!nav) {
      return false;
    }
    return (
      /iPad|iPhone|iPod/.test(nav.userAgent) ||
      (nav.userAgent.includes('Macintosh') && nav.maxTouchPoints > 1)
    );
  }
}
