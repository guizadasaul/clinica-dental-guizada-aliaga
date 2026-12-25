import type { ChatLocale } from '../domain/ChatLocale';
import {
  ADMIN_SCREENS,
  adminDelegateInPanel,
  adminInPanel,
  isDelegateOwnScreen,
} from './admin-texts';

const CHAT_LOCALES: ChatLocale[] = ['es', 'en', 'pt'];

describe('textos fijos del asistente del administrador', () => {
  it.each(ADMIN_SCREENS)(
    '%s tiene su texto en los tres idiomas, con el aviso del link',
    (screen) => {
      const texts = CHAT_LOCALES.map((locale) => adminInPanel(screen, locale));

      for (const text of texts) expect(text.length).toBeGreaterThan(30);
      expect(new Set(texts).size).toBe(CHAT_LOCALES.length);
      expect(adminInPanel(screen, 'es')).toContain('Te dejo el link abajo.');
      expect(adminInPanel(screen, 'en')).toContain('Here is the link below.');
      expect(adminInPanel(screen, 'pt')).toContain('Deixo o link abaixo.');
    },
  );

  it.each(ADMIN_SCREENS)(
    '%s, cuando hay que vincular el número, lo dice en los tres idiomas y avisa que van dos links',
    (screen) => {
      const texts = CHAT_LOCALES.map((locale) =>
        adminInPanel(screen, locale, true),
      );

      expect(new Set(texts).size).toBe(CHAT_LOCALES.length);
      expect(texts[0]).toContain(
        'Para consultarlo por WhatsApp, vincula este número desde "Mi perfil" de tu panel. Te dejo los links abajo.',
      );
      expect(texts[1]).toContain(
        'link this number from "My profile" in your panel. Here are the links below.',
      );
      expect(texts[2]).toContain(
        'vincule este número em "Meu perfil" do seu painel. Deixo os links abaixo.',
      );
      // Empieza igual que la respuesta de siempre: dónde está eso en el panel.
      expect(
        texts[0].startsWith(adminInPanel(screen, 'es').split(' Te dejo')[0]),
      ).toBe(true);
    },
  );

  it('un idioma que no conoce cae al español', () => {
    expect(adminInPanel('prices', 'fr' as ChatLocale)).toBe(
      adminInPanel('prices', 'es'),
    );
  });

  it('en español tutea y no usa voseo', () => {
    for (const screen of ADMIN_SCREENS) {
      const text = `${adminInPanel(screen, 'es')} ${adminInPanel(screen, 'es', true)}`;

      expect(text).not.toMatch(/\b(tenés|podés|querés|hacé|andá|mirá)\b/i);
      expect(text).not.toMatch(/\bturno/i);
    }
  });
});

// Un doctor con permiso de administrador en el asistente: lo del
// administrador está en un panel que su cuenta no abre.
describe('textos fijos para el doctor con permiso de administrador', () => {
  it('solo la agenda y el perfil son pantallas de su propio panel', () => {
    expect(
      ADMIN_SCREENS.filter((screen) => isDelegateOwnScreen(screen)),
    ).toEqual(['agenda', 'profile']);
  });

  it.each(ADMIN_SCREENS)(
    '%s tiene su texto en los tres idiomas y no promete un link que no va',
    (screen) => {
      const texts = CHAT_LOCALES.map((locale) =>
        adminDelegateInPanel(screen, locale),
      );
      const own = isDelegateOwnScreen(screen);

      for (const text of texts) expect(text.length).toBeGreaterThan(30);
      expect(new Set(texts).size).toBe(CHAT_LOCALES.length);
      expect(texts[0].includes('Te dejo el link abajo.')).toBe(own);
      expect(texts[1].includes('Here is the link below.')).toBe(own);
      expect(texts[2].includes('Deixo o link abaixo.')).toBe(own);
    },
  );

  it('lo del administrador dice con qué cuenta se entra y que desde el asistente solo se consulta', () => {
    for (const screen of ADMIN_SCREENS.filter(
      (name) => !isDelegateOwnScreen(name),
    )) {
      expect(adminDelegateInPanel(screen, 'es')).toMatch(
        /^Eso se hace en ".+" del panel del administrador, al que se entra con la cuenta de la clínica\. Desde aquí solo puedo consultarlo\.$/,
      );
    }
  });

  it.each(ADMIN_SCREENS)(
    '%s, cuando falta vincular el número, dice cómo y deja un solo link',
    (screen) => {
      const [es, en, pt] = CHAT_LOCALES.map((locale) =>
        adminDelegateInPanel(screen, locale, true),
      );

      expect(es).toBe(
        'Lo de la clínica entera (reportes, cobros, doctores) te lo respondo por WhatsApp solo con este número vinculado: vincúlalo desde "Mi perfil" de tu panel. Te dejo el link abajo.',
      );
      expect(en).toContain('link it from "My profile" in your panel.');
      expect(pt).toContain('"Meu perfil"');
      expect(new Set([es, en, pt]).size).toBe(CHAT_LOCALES.length);
    },
  );

  it('un idioma que no conoce cae al español', () => {
    expect(adminDelegateInPanel('prices', 'fr' as ChatLocale)).toBe(
      adminDelegateInPanel('prices', 'es'),
    );
  });

  it('en español tutea y no usa voseo', () => {
    for (const screen of ADMIN_SCREENS) {
      const text = `${adminDelegateInPanel(screen, 'es')} ${adminDelegateInPanel(screen, 'es', true)}`;

      expect(text).not.toMatch(
        /\b(tenés|podés|querés|hacé|andá|mirá|vinculá)\b/i,
      );
      expect(text).not.toMatch(/\bturno/i);
    }
  });
});
