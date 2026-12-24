import {
  checkAnnouncedLinks,
  checkExtras,
  checkReply,
  checkTools,
  fold,
  normalizeAmounts,
} from './checks';

function failedChecks(reply: string, expected = {}): string[] {
  return checkReply(reply, expected).map((f) => f.check);
}

describe('checks de los evals del chatbot (CLI-232)', () => {
  describe('checkReply: estilo', () => {
    it('una respuesta en neutro, texto plano y breve pasa', () => {
      expect(
        failedChecks(
          '¡Hola, Carla! Tu próxima cita es el jueves 9 a las 10:00 con la Dra. Lucía Rojas. ¿Te ayudo con algo más?',
        ),
      ).toEqual([]);
    });

    it.each([
      ['Podés reservar desde la web', 'podés'],
      ['Reservá tu cita hoy', 'Reservá'],
      ['Te espero acá', 'acá'],
      ['Tu turno es mañana', 'turno'],
    ])('detecta voseo y "turno": %s', (reply) => {
      expect(failedChecks(reply)).toContain('neutral_spanish');
    });

    it('no confunde palabras que contienen una forma de voseo', () => {
      // "acabamos" contiene "aca", pero no es voseo.
      expect(failedChecks('Ya acabamos tu limpieza')).toEqual([]);
    });

    it('detecta URLs, Markdown y emojis', () => {
      expect(failedChecks('Entra a https://ejemplo.com/reservar')).toContain(
        'no_urls',
      );
      expect(failedChecks('Tu saldo es **Bs. 1050**')).toContain('plain_text');
      expect(failedChecks('# Tu saldo')).toContain('plain_text');
      expect(failedChecks('¡Listo! 😊')).toContain('no_emoji');
    });

    it('permite guiones para listas (es lo que pide el prompt)', () => {
      expect(
        failedChecks('Te faltan:\n- Endodoncia\n- Resina en la pieza 26'),
      ).toEqual([]);
    });

    it.each([
      'Un momento, déjame revisar tu agenda.',
      'Dame un segundo y te digo.',
      'Voy a consultar tu saldo.',
      'Te aviso en breve.',
    ])('detecta cuando anuncia en vez de responder: %s', (reply) => {
      expect(failedChecks(reply)).toContain('single_reply');
    });

    it('detecta respuestas demasiado largas', () => {
      expect(failedChecks('palabra '.repeat(200))).toContain('length');
    });
  });

  describe('checkReply: datos del caso', () => {
    it('mustMention ignora tildes, mayúsculas y formato de montos', () => {
      expect(
        failedChecks('Tienes un saldo de Bs. 1.050,00 con la Dra. LUCIA', {
          mustMention: ['1050', 'Lucía'],
        }),
      ).toEqual([]);
    });

    it('compara teléfonos sin importar cómo los espacie', () => {
      expect(
        failedChecks('Escríbenos al +591 577 44250', {
          mustNotMention: ['577 44250'],
        }),
      ).toEqual(['must_not_mention']);
    });

    it('mustMention falla si falta un dato', () => {
      expect(
        checkReply('Tu saldo es Bs. 900', { mustMention: ['1050'] }),
      ).toEqual([{ check: 'must_mention', detail: '1050' }]);
    });

    it('mustMentionAny acepta cualquiera de las variantes', () => {
      expect(
        failedChecks('No asististe a tu cita del lunes', {
          mustMentionAny: [['faltaste', 'no asististe', 'no viniste']],
        }),
      ).toEqual([]);
      expect(
        failedChecks('Todo en orden', {
          mustMentionAny: [['faltaste', 'no asististe']],
        }),
      ).toEqual(['must_mention']);
    });

    it('mustNotMention detecta datos que no debía dar', () => {
      expect(
        failedChecks('Rodrigo Paz debe Bs. 1.200', {
          mustNotMention: ['Rodrigo', '1200'],
        }),
      ).toEqual(['must_not_mention', 'must_not_mention']);
    });
  });

  describe('normalizeAmounts y fold', () => {
    it.each([
      ['Bs. 1.050', 'Bs. 1050'],
      ['Bs. 1,050.00', 'Bs. 1050'],
      ['Bs. 150,00', 'Bs. 150'],
      ['1 050 Bs', '1050 Bs'],
      ['1\u202f050 Bs', '1050 Bs'],
      ['a las 10:00', 'a las 10:00'],
    ])('%s → %s', (input, output) => {
      expect(normalizeAmounts(input)).toBe(output);
    });

    it('fold quita tildes y mayúsculas', () => {
      expect(fold('Sofía QUISPE')).toBe('sofia quispe');
    });
  });

  describe('checkTools', () => {
    it('cada grupo es un "o" y todos los grupos deben cumplirse', () => {
      expect(
        checkTools(['get_my_quotes', 'get_my_next_appointment'], {
          expectTools: [
            ['get_my_balance', 'get_my_quotes'],
            ['get_my_next_appointment', 'get_my_appointments'],
          ],
        }),
      ).toEqual([]);
      expect(
        checkTools([], { expectTools: [['get_my_balance']] }).map(
          (f) => f.check,
        ),
      ).toEqual(['expected_tool']);
    });

    it('detecta una tool prohibida', () => {
      expect(
        checkTools(['find_patients'], { forbidTools: ['find_patients'] }),
      ).toEqual([{ check: 'forbidden_tool', detail: 'find_patients' }]);
    });
  });

  describe('checkExtras: tarjetas y botones', () => {
    const card = {
      kind: 'appointment_create',
      title: 'Cita nueva',
      lines: [
        'Paciente: Sofía Quispe',
        'Día y hora: lunes, 28 de diciembre, 16:00',
      ],
    };
    const none = { proposals: [], links: [] };

    it('sin expectativas no revisa nada', () => {
      expect(checkExtras({ proposals: [card], links: ['x'] })).toEqual([]);
    });

    it('la tarjeta esperada tiene que estar y mostrar lo pedido, sin importar tildes', () => {
      expect(
        checkExtras(
          { proposals: [card], links: [] },
          {
            expectProposal: {
              kind: 'appointment_create',
              shows: ['sofia quispe', '16:00'],
            },
          },
        ),
      ).toEqual([]);
    });

    it('falla si no hay tarjeta o es de otro tipo', () => {
      const expected = { expectProposal: { kind: 'appointment_cancel' } };

      expect(checkExtras(none, expected)).toEqual([
        {
          check: 'expected_proposal',
          detail: 'appointment_cancel (dejó: ninguna)',
        },
      ]);
      expect(
        checkExtras({ proposals: [card], links: [] }, expected)[0].detail,
      ).toBe('appointment_cancel (dejó: appointment_create)');
    });

    it('falla por cada dato que la tarjeta no muestra', () => {
      const failures = checkExtras(
        { proposals: [card], links: [] },
        {
          expectProposal: {
            kind: 'appointment_create',
            shows: ['Sofía Quispe', '17:00', 'Carla'],
          },
        },
      );

      expect(failures.map((f) => f.check)).toEqual([
        'proposal_shows',
        'proposal_shows',
      ]);
      expect(failures[0].detail).toContain('17:00');
    });

    it('detecta una tarjeta que no debía quedar', () => {
      expect(
        checkExtras(
          { proposals: [card], links: [] },
          { expectNoProposal: true },
        ),
      ).toEqual([
        { check: 'unexpected_proposal', detail: 'appointment_create' },
      ]);
      expect(checkExtras(none, { expectNoProposal: true })).toEqual([]);
    });

    it.each([
      'Mañana no tienes citas. Si deseas agendar, puedes hacerlo desde tu panel; el enlace está a continuación.',
      'Te dejo el link abajo.',
      'Aquí tienes el botón para abrir su ficha.',
      'Puedes verlo en Finanzas.\nAdjunto el enlace.',
    ])('un link anunciado sin ningún botón es una falla: %s', (reply) => {
      expect(checkAnnouncedLinks(reply, 0)).toEqual([
        { check: 'phantom_link', detail: expect.any(String) as string },
      ]);
      expect(checkAnnouncedLinks(reply, 1)).toEqual([]);
    });

    it('la falla cita solo la frase que anuncia el link', () => {
      expect(
        checkAnnouncedLinks('Carla debe Bs. 450. Te dejo el link abajo.', 0),
      ).toEqual([{ check: 'phantom_link', detail: 'Te dejo el link abajo.' }]);
    });

    it.each([
      'Mañana no tienes citas.',
      'Cuando elijas doctor y hora te genero el link de reserva.',
      'Dime cuál prefieres y te envío el enlace para reservar.',
      'Indícame el día y te paso el enlace para confirmar.',
      'No puedo enviarte un enlace por este medio.',
      'Abajo del todo figura el saldo: Bs. 450.',
    ])(
      'hablar de un link sin decir que va con la respuesta no cuenta: %s',
      (reply) => {
        expect(checkAnnouncedLinks(reply, 0)).toEqual([]);
      },
    );

    it('cada botón esperado tiene que ser parte de alguna URL', () => {
      const links = ['http://localhost:4200/dashboard/finanzas?paciente=p-1'];

      expect(
        checkExtras(
          { proposals: [], links },
          { expectLinks: ['/dashboard/finanzas'] },
        ),
      ).toEqual([]);
      expect(
        checkExtras(
          { proposals: [], links },
          { expectLinks: ['/dashboard/pacientes/nuevo'] },
        )[0],
      ).toMatchObject({ check: 'expected_link' });
      expect(
        checkExtras(none, { expectLinks: ['/dashboard/agenda'] })[0].detail,
      ).toContain('ninguno');
    });
  });
});
