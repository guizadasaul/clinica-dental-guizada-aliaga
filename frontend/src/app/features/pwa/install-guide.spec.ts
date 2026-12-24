import { installGuide, type InstallStep } from './install-guide';
import type { MobileBrowser } from './utils/mobile-browser.util';

const text = (step: InstallStep) => step.parts.map((part) => part.text).join('');

const iphone = (browser: MobileBrowser) =>
  installGuide({ isIos: true, deviceName: 'iPhone', browser });
const android = (browser: MobileBrowser) =>
  installGuide({ isIos: false, deviceName: 'celular', browser });

describe('installGuide', () => {
  describe('en el iPhone', () => {
    it.each([
      ['safari', 'Toca Compartir. Si no está en la barra'],
      ['chrome', 'Toca Compartir, a la derecha de la dirección.'],
      ['edge', 'Abre el menú del navegador y toca Compartir.'],
      ['firefox', 'Abre el menú del navegador y toca Compartir.'],
      ['other', 'Abre el menú del navegador y toca Compartir.'],
    ] as const)(
      '%s: el primer paso dice dónde está Compartir en ese navegador',
      (browser, first) => {
        const guide = iphone(browser);

        expect(text(guide.steps[0])).toContain(first);
        expect(text(guide.steps[1])).toContain('Agregar a Inicio');
        expect(text(guide.steps[2])).toContain('Abrir como app web');
        expect(text(guide.steps[3])).toContain('inicia sesión y activa los avisos');
        expect(guide.copyLink).toBe('fallback');
        expect(guide.help).toContain('¿No ves «Agregar a Inicio»?');
      },
    );

    it.each(['chrome', 'edge', 'firefox', 'other'] as const)(
      '%s: los pasos no mandan a buscar nada en Safari',
      (browser) => {
        expect(iphone(browser).steps.map(text).join(' ')).not.toContain('Safari');
      },
    );

    it.each(['opera', 'embedded'] as const)('%s: copia el enlace y sigue en Safari', (browser) => {
      const guide = iphone(browser);

      expect(guide.copyLink).toBe('first');
      expect(text(guide.steps[0])).toContain('Copia el enlace');
      expect(text(guide.steps[1])).toContain('Abre Safari');
      expect(guide.help).toBeNull();
    });

    it('el título y la explicación nombran el aparato', () => {
      const ipad = installGuide({ isIos: true, deviceName: 'iPad', browser: 'safari' });

      expect(ipad.title).toBe('Instala la app en tu iPad');
      expect(ipad.lead).toContain('En el iPad, los avisos llegan solo a la app instalada');
    });
  });

  describe('en Android', () => {
    it.each([
      ['chrome', 'menú de Chrome'],
      ['firefox', 'menú del navegador'],
      ['edge', 'menú del navegador'],
      ['opera', 'menú del navegador'],
      ['other', 'menú del navegador'],
    ] as const)('%s: se instala desde su menú, sin cambiar de navegador', (browser, menu) => {
      const guide = android(browser);

      expect(text(guide.steps[0])).toContain(menu);
      expect(text(guide.steps[1])).toContain('Instalar o Agregar a la pantalla de inicio');
      expect(guide.copyLink).toBeNull();
      expect(guide.help).toContain('puede que ya la tengas');
    });

    it('dentro de otra app: copia el enlace y sigue en Chrome', () => {
      const guide = android('embedded');

      expect(guide.copyLink).toBe('first');
      expect(text(guide.steps[1])).toContain('Abre Chrome');
      expect(guide.steps.map(text).join(' ')).not.toContain('Safari');
    });
  });

  it('lo que hay que tocar va destacado, y el resto del texto no', () => {
    expect(iphone('chrome').steps[0].parts).toEqual([
      { text: 'Toca ', strong: false },
      { text: 'Compartir', strong: true },
      { text: ', a la derecha de la dirección.', strong: false },
    ]);
  });
});
