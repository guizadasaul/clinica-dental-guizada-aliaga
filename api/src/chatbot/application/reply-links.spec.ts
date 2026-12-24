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
  withoutLinkAnnouncements,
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

  describe('withoutLinkAnnouncements: un link anunciado que no existe', () => {
    it.each([
      // Lo que contestó en staging a «¿qué citas tengo mañana?».
      [
        'Mañana no tienes citas programadas. Si deseas agendar, reprogramar o cancelar alguna, puedes hacerlo desde tu panel; el enlace está a continuación.',
        'Mañana no tienes citas programadas. Si deseas agendar, reprogramar o cancelar alguna, puedes hacerlo desde tu panel.',
      ],
      // Las dos que dio en los evals después de consultar la agenda.
      [
        'Tienes dos citas.\n\nSi deseas cancelar alguna, lo puedes hacer en tu agenda del panel. Te dejo el link.',
        'Tienes dos citas.\n\nSi deseas cancelar alguna, lo puedes hacer en tu agenda del panel.',
      ],
      [
        '- 10:00 – Carla Mendoza\n- 11:00 – Jorge Mendoza\n\nPara cancelar la cita de Carla Mendoza, abre el panel de agenda con el enlace que te dejo a continuación.',
        '- 10:00 – Carla Mendoza\n- 11:00 – Jorge Mendoza',
      ],
      [
        'Carla debe Bs. 450. Aquí tienes el botón para cobrarle.',
        'Carla debe Bs. 450.',
      ],
      ['Te dejo el link abajo. ¿Algo más?', '¿Algo más?'],
      ['Here is the link below. Anything else?', 'Anything else?'],
      ['Deixo o link abaixo. Mais alguma coisa?', 'Mais alguma coisa?'],
    ])('saca solo la frase que lo anuncia: %s', (reply, expected) => {
      expect(withoutLinkAnnouncements(reply)).toBe(expected);
    });

    it.each([
      'Mañana no tienes citas programadas.',
      // Promete el link para después: es lo que hace al elegir doctor y hora.
      'Elige día y hora y te envío el enlace para confirmar la reserva.',
      'Cuando elijas doctor y hora te genero el link de reserva.',
      'No puedo enviarte un enlace por este medio.',
      // «abajo» sin hablar de un link, y «trabajo», que lo contiene.
      'Abajo del todo figura el saldo: Bs. 450.',
      'El botón de pago no reemplaza el trabajo del doctor.',
      'Inicia sesión en la web con tu cuenta.',
    ])(
      'no toca lo que no anuncia un link junto a la respuesta: %s',
      (reply) => {
        expect(withoutLinkAnnouncements(reply)).toBe(reply);
      },
    );

    it('un punto después de una abreviatura o antes de un número no corta la frase', () => {
      expect(
        withoutLinkAnnouncements(
          'La Dra. Lucía te atiende el lunes y cuesta Bs. 150. Te dejo el link abajo.',
        ),
      ).toBe('La Dra. Lucía te atiende el lunes y cuesta Bs. 150.');
      // Entera es una sola frase: se va completa, no queda «Lucía lo vea.» suelto.
      expect(
        withoutLinkAnnouncements(
          'Hay cupo el lunes. Te dejo el link abajo para que la Dra. Lucía lo vea.',
        ),
      ).toBe('Hay cupo el lunes.');
    });

    it('si la respuesta era solo el anuncio, queda vacía', () => {
      expect(withoutLinkAnnouncements('Te dejo el link abajo.')).toBe('');
      expect(withoutLinkAnnouncements('')).toBe('');
    });

    it('conserva el renglón en blanco entre párrafos, sin duplicarlo', () => {
      expect(
        withoutLinkAnnouncements('Uno.\n\nTe dejo el botón debajo.\n\nDos.'),
      ).toBe('Uno.\n\nDos.');
      expect(withoutLinkAnnouncements('Uno.\n\nDos.')).toBe('Uno.\n\nDos.');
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
