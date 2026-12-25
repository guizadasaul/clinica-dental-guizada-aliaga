import type { ChatLocale } from '../domain/ChatLocale';
import { ADMIN_SCREENS, adminInPanel } from './admin-texts';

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

  it('un idioma que no conoce cae al español', () => {
    expect(adminInPanel('prices', 'fr' as ChatLocale)).toBe(
      adminInPanel('prices', 'es'),
    );
  });

  it('en español tutea y no usa voseo', () => {
    for (const screen of ADMIN_SCREENS) {
      const text = adminInPanel(screen, 'es');

      expect(text).not.toMatch(/\b(tenés|podés|querés|hacé|andá|mirá)\b/i);
      expect(text).not.toMatch(/\bturno/i);
    }
  });
});
