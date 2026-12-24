import { CHAT_ACTION_KINDS } from '../domain/ChatAction';
import type { ChatLocale } from '../domain/ChatLocale';
import {
  FIELD,
  KIND_TEXTS,
  LINK,
  longDateTime,
  minutesLabel,
  NOTE,
  OUTCOME,
  shortDateTime,
  tr,
} from './action-texts';

const LOCALES: ChatLocale[] = ['es', 'en', 'pt'];
const NOW = new Date('2026-12-24T15:00:00Z');

describe('textos de las tarjetas de propuesta', () => {
  it('tr devuelve el idioma pedido, y español por defecto o ante uno desconocido', () => {
    expect(tr(FIELD.patient)).toBe('Paciente');
    expect(tr(FIELD.patient, 'en')).toBe('Patient');
    expect(tr(FIELD.when, 'pt')).toBe('Dia e hora');
    expect(tr(FIELD.when, 'fr' as ChatLocale)).toBe('Día y hora');
  });

  it('cada tipo de propuesta tiene título, botón y texto de «hecho» en los tres idiomas', () => {
    expect(Object.keys(KIND_TEXTS).sort((a, b) => a.localeCompare(b))).toEqual(
      [...CHAT_ACTION_KINDS].sort((a, b) => a.localeCompare(b)),
    );
    for (const kind of CHAT_ACTION_KINDS) {
      for (const locale of LOCALES) {
        expect(KIND_TEXTS[kind].title[locale]).toBeTruthy();
        expect(KIND_TEXTS[kind].confirm[locale]).toBeTruthy();
        expect(KIND_TEXTS[kind].done[locale]).toBeTruthy();
      }
    }
  });

  it('ningún texto quedó sin traducir', () => {
    const groups = { FIELD, NOTE, LINK, OUTCOME };
    for (const [group, texts] of Object.entries(groups)) {
      for (const [key, text] of Object.entries(texts)) {
        for (const locale of LOCALES) {
          expect(`${group}.${key}.${locale}: ${text[locale]}`).not.toMatch(
            /: (undefined)?$/,
          );
        }
      }
    }
  });

  // El botón dice la acción con su objeto: «Confirmar» o «Aceptar» no dicen qué pasa.
  it.each(CHAT_ACTION_KINDS)('el botón de %s nombra la acción', (kind) => {
    const label = KIND_TEXTS[kind].confirm.es;

    expect(label).not.toMatch(/^(confirmar|aceptar|ok|sí)$/i);
    expect(label.split(' ').length).toBeGreaterThanOrEqual(2);
  });

  it('el español es neutro: "cita", nunca "turno", y sin voseo', () => {
    const groups: Record<string, object>[] = [
      KIND_TEXTS,
      FIELD,
      NOTE,
      LINK,
      OUTCOME,
    ];
    const spanish = groups
      .flatMap((group) => Object.values(group))
      .flatMap((entry) =>
        'es' in entry
          ? [(entry as { es: string }).es]
          : Object.values(entry as Record<string, { es: string }>).map(
              (text) => text.es,
            ),
      )
      .join(' | ');

    expect(spanish).not.toMatch(/\bturno/i);
    expect(spanish).not.toMatch(/\b(tenés|querés|podés|pedímelo|revisalo)\b/i);
  });

  describe('fechas en el huso de la clínica', () => {
    const at = new Date('2026-12-29T14:30:00Z');

    it('larga y corta, con hora de 24 h', () => {
      expect(longDateTime(at, 'es', NOW)).toBe(
        'martes, 29 de diciembre, 10:30',
      );
      expect(shortDateTime(at, 'es', NOW)).toBe('mar, 29 dic, 10:30');
      expect(longDateTime(new Date('2026-12-29T22:05:00Z'), 'es', NOW)).toBe(
        'martes, 29 de diciembre, 18:05',
      );
    });

    it('usa el día de la clínica aunque en UTC ya sea el siguiente', () => {
      expect(longDateTime(new Date('2026-12-30T02:00:00Z'), 'es', NOW)).toBe(
        'martes, 29 de diciembre, 22:00',
      );
    });

    it('muestra el año solo cuando no es el actual', () => {
      const nextYear = new Date('2027-01-05T14:30:00Z');

      expect(longDateTime(nextYear, 'es', NOW)).toBe(
        'martes, 5 de enero de 2027, 10:30',
      );
      expect(shortDateTime(nextYear, 'es', NOW)).toContain('2027');
      expect(shortDateTime(at, 'es', NOW)).not.toContain('2026');
    });

    it('en inglés y portugués, y español ante un idioma desconocido', () => {
      expect(longDateTime(at, 'en', NOW)).toContain('Tuesday');
      expect(longDateTime(at, 'pt', NOW)).toContain('dezembro');
      expect(longDateTime(at, 'fr' as ChatLocale, NOW)).toBe(
        longDateTime(at, 'es', NOW),
      );
    });

    it('sin argumentos usa español y la fecha de hoy', () => {
      const soon = new Date(Date.now() + 60 * 60_000);

      expect(longDateTime(soon)).toBe(longDateTime(soon, 'es', new Date()));
      expect(shortDateTime(soon)).toBe(shortDateTime(soon, 'es', new Date()));
    });
  });

  it('minutesLabel', () => {
    expect(minutesLabel(45)).toBe('45 min');
  });
});
