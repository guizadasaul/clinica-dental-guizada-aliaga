import type { MobileBrowser } from './utils/mobile-browser.util';

/** Un trozo del texto de un paso; `strong` es lo que hay que buscar en la pantalla. */
interface StepPart {
  readonly text: string;
  readonly strong: boolean;
}

export interface InstallStep {
  /** El mismo ícono que la persona va a ver en su celular. */
  readonly icon: string;
  readonly parts: readonly StepPart[];
}

export interface InstallGuide {
  readonly title: string;
  readonly lead: string;
  readonly steps: readonly InstallStep[];
  /**
   * El botón «Copiar enlace»: el primer paso si hay que cambiar de navegador
   * (`first`), o la salida si los pasos no sirven (`fallback`).
   */
  readonly copyLink: 'first' | 'fallback' | null;
  /** Qué hacer si no aparece la opción; null si ya lo dicen los pasos. */
  readonly help: string | null;
}

export interface GuideDevice {
  readonly isIos: boolean;
  /** «iPhone» o «iPad»; en Android, «celular». */
  readonly deviceName: string;
  readonly browser: MobileBrowser;
}

/** Entre asteriscos va lo que hay que tocar: `Toca *Compartir* en la barra`. */
function step(icon: string, text: string): InstallStep {
  const parts = text
    .split('*')
    .map((part, index) => ({ text: part, strong: index % 2 === 1 }))
    .filter((part) => part.text);
  return { icon, parts };
}

// ─── iPhone y iPad: siempre desde Compartir, en cualquier navegador ──────────

const IOS_SHARE_MENU = 'Abre el menú del navegador y toca *Compartir*.';

/** Dónde está «Compartir» en cada navegador que permite instalar. */
const IOS_SHARE: Partial<Record<MobileBrowser, string>> = {
  safari: 'Toca *Compartir*. Si no está en la barra, búscalo en el menú junto a la dirección.',
  chrome: 'Toca *Compartir*, a la derecha de la dirección.',
};

const IOS_ADD: readonly InstallStep[] = [
  step('add_box', 'Baja por la lista y elige *Agregar a Inicio*.'),
  step('check_circle', 'Toca *Agregar*. Si aparece *Abrir como app web*, déjalo activado.'),
];

const IOS_OPEN = step(
  'touch_app',
  'Abre *Guizada Aliaga* desde el ícono, inicia sesión y activa los avisos en Inicio.',
);

const COPY = step('content_copy', 'Copia el enlace con el botón de abajo.');

/**
 * Opera va con Safari porque no hay confirmación de que ofrezca «Agregar a
 * Inicio» en el iPhone; Chrome, Edge y Firefox sí, desde iOS 16.4.
 */
const IOS_VIA_SAFARI: ReadonlySet<MobileBrowser> = new Set(['embedded', 'opera']);

function iosGuide(device: GuideDevice): InstallGuide {
  const title = `Instala la app en tu ${device.deviceName}`;
  if (IOS_VIA_SAFARI.has(device.browser)) {
    return {
      title,
      lead: `En el ${device.deviceName}, los avisos llegan solo a la app instalada. Instálala desde Safari:`,
      steps: [
        COPY,
        step('open_in_browser', 'Abre *Safari* y pega el enlace en la dirección.'),
        step('ios_share', 'En Safari, toca *Compartir* y elige *Agregar a Inicio*.'),
        IOS_OPEN,
      ],
      copyLink: 'first',
      help: null,
    };
  }
  return {
    title,
    lead: `En el ${device.deviceName}, los avisos llegan solo a la app instalada en la pantalla de inicio.`,
    steps: [step('ios_share', IOS_SHARE[device.browser] ?? IOS_SHARE_MENU), ...IOS_ADD, IOS_OPEN],
    copyLink: 'fallback',
    help: '¿No ves «Agregar a Inicio»? Copia el enlace, ábrelo en la app Safari y repite los pasos.',
  };
}

// ─── Android: desde el menú del navegador ────────────────────────────────────

const ANDROID_ADD: readonly InstallStep[] = [
  step('add_to_home_screen', 'Elige *Instalar* o *Agregar a la pantalla de inicio* y confirma.'),
  step('touch_app', 'Abre *Guizada Aliaga* desde el ícono.'),
];

function androidGuide(device: GuideDevice): InstallGuide {
  const title = 'Instala la app en este dispositivo';
  if (device.browser === 'embedded') {
    return {
      title,
      lead: 'Este navegador no puede instalarla ni recibir avisos. Hazlo desde Chrome:',
      steps: [
        COPY,
        step('open_in_browser', 'Abre *Chrome* y pega el enlace en la dirección.'),
        step('more_vert', 'Abre el menú de Chrome, los tres puntos junto a la dirección.'),
        ...ANDROID_ADD,
      ],
      copyLink: 'first',
      help: null,
    };
  }
  const menu =
    device.browser === 'chrome'
      ? 'Abre el menú de Chrome, los tres puntos junto a la dirección.'
      : 'Abre el menú del navegador: los tres puntos o las tres líneas.';
  return {
    title,
    lead: 'Así la abres desde tu pantalla de inicio, como cualquier app.',
    steps: [step('more_vert', menu), ...ANDROID_ADD],
    copyLink: null,
    help: 'Si el menú no lo ofrece, puede que ya la tengas: búscala entre tus apps.',
  };
}

/** Los pasos para instalar la app desde el navegador que la persona está usando. */
export function installGuide(device: GuideDevice): InstallGuide {
  return device.isIos ? iosGuide(device) : androidGuide(device);
}
