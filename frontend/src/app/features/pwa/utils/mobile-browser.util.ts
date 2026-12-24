/**
 * El navegador del celular, para mostrar los pasos que de verdad tiene en
 * pantalla. `embedded` es el navegador que viene dentro de otra app (la app
 * de Google, Instagram, Facebook): no instala ni recibe avisos. `other` es
 * uno que no reconocemos: lleva los pasos generales.
 */
export type MobileBrowser =
  'safari' | 'chrome' | 'edge' | 'firefox' | 'opera' | 'embedded' | 'other';

/** Apps que abren los enlaces en su propio navegador, en iPhone y en Android. */
const EMBEDDED = /\bGSA\/|\bFBA[NV]\/|\bFB_IAB\/|\bInstagram\b|\bMessenger\b|; wv\)/;

/** Cada navegador se nombra distinto en el iPhone y en Android. */
const NAMED: readonly (readonly [RegExp, MobileBrowser])[] = [
  [/\b(?:EdgiOS|EdgA|Edg)\//, 'edge'],
  [/\b(?:FxiOS|Firefox)\//, 'firefox'],
  [/\b(?:OPT|OPiOS|OPR)\//, 'opera'],
  // Samsung Internet se presenta también como Chrome, pero su menú es otro.
  [/\bSamsungBrowser\//, 'other'],
  [/\b(?:CriOS|Chrome)\//, 'chrome'],
];

export function detectMobileBrowser(userAgent: string, isIos: boolean): MobileBrowser {
  // En el iPhone, el navegador de otra app no se presenta como Safari.
  if (EMBEDDED.test(userAgent) || (isIos && !userAgent.includes('Safari/'))) {
    return 'embedded';
  }
  const named = NAMED.find(([pattern]) => pattern.test(userAgent));
  if (named) {
    return named[1];
  }
  return isIos && userAgent.includes('Version/') ? 'safari' : 'other';
}
