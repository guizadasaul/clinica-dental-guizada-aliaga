import { detectMobileBrowser } from './mobile-browser.util';

const IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const IPAD_AS_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko)';

describe('detectMobileBrowser', () => {
  it.each([
    ['Safari', `${IOS} Version/26.1 Mobile/15E148 Safari/604.1`, 'safari'],
    ['Chrome', `${IOS} CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1`, 'chrome'],
    ['Edge', `${IOS} Version/26.0 EdgiOS/143.0 Mobile/15E148 Safari/605.1.15`, 'edge'],
    ['Firefox', `${IOS} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, 'firefox'],
    ['Opera', `${IOS} Version/26.1 Mobile/15E148 Safari/604.1 OPT/6.8.5`, 'opera'],
    ['Opera Mini', `${IOS} OPiOS/16.0.15 Mobile/15E148 Safari/9537.53`, 'opera'],
    ['la app de Google', `${IOS} GSA/399.0 Mobile/15E148 Safari/604.1`, 'embedded'],
    ['Instagram', `${IOS} Mobile/15E148 Instagram 410.0 (iPhone17,1)`, 'embedded'],
    ['Facebook', `${IOS} Mobile/15E148 [FBAN/FBIOS;FBAV/540.0]`, 'embedded'],
    ['una app cualquiera (sin Safari/)', `${IOS} Mobile/15E148`, 'embedded'],
    ['uno que no conocemos', `${IOS} Mobile/15E148 DuckDuckGo/7 Safari/605.1.15`, 'other'],
    ['Chrome en el iPad', `${IPAD_AS_MAC} CriOS/143.0 Version/26.0 Safari/605.1.15`, 'chrome'],
    ['Safari en el iPad', `${IPAD_AS_MAC} Version/26.1 Safari/605.1.15`, 'safari'],
  ])('en iPhone y iPad reconoce %s', (_name, userAgent, expected) => {
    expect(detectMobileBrowser(userAgent, true)).toBe(expected);
  });

  it.each([
    ['Chrome', `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36`, 'chrome'],
    ['Edge', `${ANDROID} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0`, 'edge'],
    ['Opera', `${ANDROID} Chrome/142.0.0.0 Mobile Safari/537.36 OPR/93.0`, 'opera'],
    ['Samsung', `${ANDROID} SamsungBrowser/29.0 Chrome/136.0 Mobile Safari/537.36`, 'other'],
    ['Firefox', 'Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0', 'firefox'],
    [
      'Instagram',
      'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 Version/4.0 Chrome/143.0 Mobile Safari/537.36 Instagram 410.0',
      'embedded',
    ],
    [
      'la app de Google',
      `${ANDROID} Version/4.0 Chrome/143.0 Mobile Safari/537.36 GSA/16.48`,
      'embedded',
    ],
  ])('en Android reconoce %s', (_name, userAgent, expected) => {
    expect(detectMobileBrowser(userAgent, false)).toBe(expected);
  });

  it('sin identificación (prerender) lleva los pasos generales', () => {
    expect(detectMobileBrowser('', false)).toBe('other');
  });
});
