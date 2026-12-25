import { CHAT_ACTION_KINDS } from '../domain/ChatAction';
import type { ChatLocale } from '../domain/ChatLocale';
import {
  bobLabel,
  FIELD,
  KIND_TEXTS,
  LINK,
  longDate,
  longDateTime,
  minutesLabel,
  NOTE,
  OUTCOME,
  PHRASE,
  shortDate,
  shortDateTime,
  SURFACE,
  tr,
  usdLabel,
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
    const groups = { FIELD, NOTE, LINK, OUTCOME, SURFACE };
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
          : Object.values(entry as Record<string, { es: string } | string>).map(
              // La frase que solo lee el modelo (history) es un texto suelto.
              (text) => (typeof text === 'string' ? text : text.es),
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

  // «Guardada» se leería como un pago recibido, o como una invitación ya
  // enviada cuando por WhatsApp todavía la tiene que mandar él.
  it('solo el cobro con QR y la invitación le cuentan al modelo otra cosa que «guardada»', () => {
    const withHistory = CHAT_ACTION_KINDS.filter(
      (kind) => KIND_TEXTS[kind].history,
    );

    expect(withHistory).toEqual(['qr_charge_create', 'patient_invite_send']);
    expect(KIND_TEXTS.qr_charge_create.history).toContain(
      'el pago NO está confirmado todavía',
    );
    expect(KIND_TEXTS.patient_invite_send.history).toContain(
      'por WhatsApp la envía él',
    );
  });

  describe('montos', () => {
    it('en bolivianos, como en el resto del sistema: punto de miles y dos decimales', () => {
      expect(bobLabel(450)).toBe('Bs. 450,00');
      expect(bobLabel(1250.5)).toBe('Bs. 1.250,50');
      expect(bobLabel(0)).toBe('Bs. 0,00');
    });

    it('en dólares, con el mismo formato', () => {
      expect(usdLabel(50)).toBe('USD 50,00');
      expect(usdLabel(1500.75)).toBe('USD 1.500,75');
    });
  });

  describe('un día sin hora', () => {
    const day = new Date('2026-12-22T16:00:00Z');

    it('largo, con el año solo cuando no es el actual', () => {
      expect(longDate(day, 'es', NOW)).toBe('martes, 22 de diciembre');
      expect(longDate(new Date('2025-11-03T16:00:00Z'), 'es', NOW)).toBe(
        'lunes, 3 de noviembre de 2025',
      );
      expect(longDate(day, 'en', NOW)).toContain('Tuesday');
    });

    it('corto, siempre con el año: nombra un presupuesto', () => {
      expect(shortDate(day, 'es')).toBe('22 dic 2026');
      expect(shortDate(day, 'pt')).toContain('2026');
    });

    it('usa el día de la clínica aunque en UTC ya sea el siguiente', () => {
      expect(shortDate(new Date('2026-12-23T02:00:00Z'), 'es')).toBe(
        '22 dic 2026',
      );
    });

    it('sin argumentos usa español y la fecha de hoy', () => {
      expect(longDate(day)).toBe(longDate(day, 'es', new Date()));
      expect(shortDate(day)).toBe(shortDate(day, 'es'));
    });
  });

  it('las frases con datos adentro salen en los tres idiomas', () => {
    const phrases = [
      PHRASE.today,
      PHRASE.quoteOf('12 dic 2026'),
      PHRASE.planPriceChanges('Bs. 300,00', 'Bs. 250,00'),
      PHRASE.quoteTotalChanges('Bs. 500,00', 'Bs. 700,00'),
    ];

    for (const phrase of phrases) {
      for (const locale of LOCALES) {
        expect(phrase[locale]).toBeTruthy();
      }
    }
    expect(PHRASE.quoteOf('12 dic 2026').es).toBe('el del 12 dic 2026');
    expect(PHRASE.planPriceChanges('Bs. 300,00', 'Bs. 250,00').en).toBe(
      'The quote said Bs. 300,00: it becomes Bs. 250,00.',
    );
    expect(PHRASE.quoteTotalChanges('Bs. 500,00', 'Bs. 700,00').pt).toBe(
      'O total do orçamento passa de Bs. 500,00 para Bs. 700,00.',
    );
  });
});
