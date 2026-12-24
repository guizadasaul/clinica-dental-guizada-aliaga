import type { ChatLink } from '../domain/ChatLink';
import type { ChatLocale } from './fallback-reply';
import {
  actionReply,
  claimsProposal,
  linkOnlyReply,
  mergeLinks,
  noProposalReply,
  PROPOSAL_NOTE_PREFIX,
  qrOnlyReply,
  removeUrls,
} from './reply-links';

describe('reply-links', () => {
  describe('removeUrls', () => {
    it('saca links de reserva completos o recortados y deja el resto del texto', () => {
      expect(
        removeUrls(
          'Reserva acá: https://guizadaaliaga.com/reservar?slot=x&doctorId=ab12...\nTe esperamos.',
        ),
      ).toBe('Reserva acá:\nTe esperamos.');
    });

    it('saca también un link sin protocolo', () => {
      expect(removeUrls('Link: localhost:4200/reservar?slot=1 listo')).toBe(
        'Link: listo',
      );
    });

    it('no toca un texto sin links de reserva', () => {
      expect(removeUrls('Atendemos de lunes a sábado.')).toBe(
        'Atendemos de lunes a sábado.',
      );
    });

    it('devuelve vacío si el texto era solo el link', () => {
      expect(removeUrls('  http://localhost:4200/reservar?slot=1  ')).toBe('');
    });
  });

  describe('removeUrls: cualquier URL inventada (CLI-145)', () => {
    it.each([
      'https://clinicadentalguizadaaliaga.com/booking?token=generated_link_12345',
      'www.clinica.com',
      'clinica-dental.bo/turnos',
      'wa.me/59157744250',
      '(https://ejemplo.com/x)',
    ])('saca %s', (url) => {
      expect(removeUrls(`Reservá acá: ${url} gracias`)).toBe(
        'Reservá acá: gracias',
      );
    });

    it('no toca emails, fechas ni montos', () => {
      const text =
        'Escribí a clinicadentalguizadaaliaga@gmail.com. Pagado el 24/09/2026: 1/2 del total, Bs. 1.500.';
      expect(removeUrls(text)).toBe(text);
    });
  });

  describe('mergeLinks', () => {
    it('agrega sin repetir URLs, en orden', () => {
      const target: ChatLink[] = [{ label: 'A', url: 'u1' }];

      mergeLinks(target, [
        { label: 'A otra vez', url: 'u1' },
        { label: 'B', url: 'u2' },
      ]);

      expect(target).toEqual([
        { label: 'A', url: 'u1' },
        { label: 'B', url: 'u2' },
      ]);
    });
  });

  describe('linkOnlyReply', () => {
    it('usa castellano por defecto y ante un idioma desconocido', () => {
      expect(linkOnlyReply()).toBe('Te dejo el link abajo.');
      expect(linkOnlyReply('fr' as ChatLocale)).toBe('Te dejo el link abajo.');
      expect(linkOnlyReply('pt')).toBe('Deixo o link abaixo.');
    });
  });

  describe('qrOnlyReply', () => {
    it('usa castellano por defecto y ante un idioma desconocido', () => {
      expect(qrOnlyReply()).toContain('Ya pagué');
      expect(qrOnlyReply('fr' as ChatLocale)).toBe(qrOnlyReply('es'));
      expect(qrOnlyReply('en')).toContain('I paid');
    });
  });

  describe('respuestas fijas de un turno con propuesta', () => {
    it('una tarjeta: pide revisar y confirmar, sin afirmar que quedó hecho', () => {
      expect(actionReply()).toBe('Revisa los datos y confirma.');
      expect(actionReply('en', 1)).toBe('Check the details and confirm.');
      expect(actionReply('pt', 1)).toBe('Confira os dados e confirme.');
      expect(actionReply('fr' as ChatLocale, 1)).toBe(actionReply('es', 1));
    });

    it('varias tarjetas: lo dice en plural', () => {
      expect(actionReply('es', 2)).toBe(
        'Revisa los datos de cada tarjeta y confirma.',
      );
      expect(actionReply('en', 3)).toContain('each card');
    });

    it.each(['agendada', 'agendé', 'listo', 'guardado', 'scheduled', 'saved'])(
      'ninguna dice "%s"',
      (word) => {
        for (const locale of ['es', 'en', 'pt'] as const) {
          expect(actionReply(locale, 1).toLowerCase()).not.toContain(word);
          expect(actionReply(locale, 2).toLowerCase()).not.toContain(word);
        }
      },
    );
  });

  describe('claimsProposal', () => {
    it.each([
      'Revisa los datos y confirma.',
      'Listo. Revisa los datos de cada tarjeta y confirma.',
      'Check the details and confirm.',
      'Confira os dados de cada cartão e confirme.',
      `${PROPOSAL_NOTE_PREFIX} Cita nueva. Paciente: Ana Rojas. Estado: confirmada.]`,
    ])('"%s" anuncia una tarjeta', (text) => {
      expect(claimsProposal(text)).toBe(true);
    });

    it.each([
      'Tienes 3 citas mañana.',
      'Dime el día y la hora para agendarla.',
      'Te propongo el martes a las 10.',
      '',
    ])('"%s" no anuncia ninguna', (text) => {
      expect(claimsProposal(text)).toBe(false);
    });
  });

  describe('noProposalReply', () => {
    it('dice que no hay propuesta y qué hace falta, en el idioma del doctor', () => {
      expect(noProposalReply()).toContain('No llegué a preparar la propuesta');
      expect(noProposalReply('en')).toContain("couldn't prepare");
      expect(noProposalReply('pt')).toContain('Não consegui');
      expect(noProposalReply('fr' as ChatLocale)).toBe(noProposalReply('es'));
    });

    it('no se confunde con el anuncio de una tarjeta', () => {
      for (const locale of ['es', 'en', 'pt'] as const) {
        expect(claimsProposal(noProposalReply(locale))).toBe(false);
      }
    });
  });
});
