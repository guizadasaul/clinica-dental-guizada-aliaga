import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

/** El evento que Chrome y Edge disparan cuando la app se puede instalar. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/**
 * Instalar la app en la pantalla de inicio. Android, Chrome y Edge avisan
 * cuando se puede (`beforeinstallprompt`) y muestran su propia ventana; el
 * iPhone no: ahí solo se puede desde Compartir → «Agregar a inicio», y es la
 * única forma de recibir avisos.
 */
@Injectable({ providedIn: 'root' })
export class PwaInstallService {
  private readonly window = inject(DOCUMENT).defaultView;
  private deferredPrompt: BeforeInstallPromptEvent | null = null;

  /** true si se está usando la app instalada (no el navegador). */
  readonly isStandalone = signal(this.detectStandalone());

  /** true en Android/Chrome/Edge cuando se puede ofrecer «Instalar app». */
  readonly canPromptInstall = signal(false);

  /**
   * iPhone o iPad. No hay forma de detectarlo por capacidad: el iPad con
   * iPadOS se presenta como Mac, se lo reconoce por la pantalla táctil.
   */
  readonly isIos = this.detectIos();

  /** Celular o tablet: los aparatos para los que se pensó la app instalable. */
  readonly isHandheld = this.isIos || /Android/.test(this.window?.navigator?.userAgent ?? '');

  /** iPhone o iPad en el navegador: hay que instalar a mano para tener avisos. */
  readonly needsManualInstall = computed(() => this.isIos && !this.isStandalone());

  /** Se puede instalar de alguna forma desde este navegador. */
  readonly canInstall = computed(() => this.canPromptInstall() || this.needsManualInstall());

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
