import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { ADMIN_SCREENS } from '../../application/admin-texts';
import type { AdminScreen } from '../../application/admin-texts';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_LINKED,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ADMIN_PANEL_TOOLS, AdminPanelLinkTool } from './admin-panel.tools';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';

const admin: ChatActor = {
  kind: 'user',
  userId: 'admin-1',
  role: UserRole.ADMIN,
  patientId: null,
};

describe('admin_panel_link: el link a la pantalla donde el administrador hace el cambio', () => {
  const tool = () => new AdminPanelLinkTool();
  const run = (
    screen: AdminScreen,
    context = WEB_SESSION,
  ): Promise<ToolOutputWithLinks> =>
    tool().execute(admin, { screen }, context) as Promise<ToolOutputWithLinks>;

  it('exporta la herramienta', () => {
    expect(ADMIN_PANEL_TOOLS).toEqual([AdminPanelLinkTool]);
  });

  it.each<ChatActor>([
    { kind: 'anonymous' },
    {
      kind: 'user',
      userId: 'd1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
    },
    { kind: 'user', userId: 'p1', role: UserRole.PATIENT, patientId: 'p1' },
    // La marca del permiso solo vale en un doctor.
    {
      kind: 'user',
      userId: 'p2',
      role: UserRole.PATIENT,
      patientId: 'p2',
      adminAccess: true,
    },
  ])(
    'a quien no es el administrador (%p) no le deja ningún link',
    async (actor) => {
      await expect(
        tool().execute(actor, { screen: 'prices' }, WEB_SESSION),
      ).resolves.toEqual({ error: 'not_admin' });
    },
  );

  it.each<[AdminScreen, string, string, string]>([
    ['reports', 'Ver reportes', '/dashboard', 'Los reportes completos'],
    [
      'agenda',
      'Abrir la agenda',
      '/dashboard/agenda',
      'La agenda de la clínica entera',
    ],
    [
      'doctors',
      'Ver doctores',
      '/dashboard/doctores',
      'Eso se hace en "Doctores"',
    ],
    [
      'prices',
      'Cambiar precios',
      '/dashboard/precios',
      'Los precios se cambian en "Precios"',
    ],
    [
      'comments',
      'Revisar comentarios',
      '/dashboard/comentarios',
      'se aprueban o se rechazan en "Comentarios"',
    ],
    [
      'receipts',
      'Abrir Recibos',
      '/dashboard/recibos',
      'El número del próximo recibo se cambia en "Recibos"',
    ],
    [
      'profile',
      'Abrir mi perfil',
      '/dashboard/perfil',
      'En "Mi perfil" de tu panel están tu cuenta y el asistente por WhatsApp',
    ],
  ])(
    '%s: deja el botón «%s» y la respuesta ya escrita',
    async (screen, label, path, reply) => {
      const result = await run(screen);

      expect(result).toBeInstanceOf(ToolOutputWithLinks);
      expect(result.links).toEqual([
        { label, url: `http://localhost:4200${path}` },
      ]);
      expect(result.attachments).toEqual([]);
      // Texto fijo: cierra el turno sin otra llamada al modelo.
      expect(result.finalReply).toContain(reply);
      expect(result.finalReply).toContain('Te dejo el link abajo.');
      expect(result.data).toEqual({ answered: true });
    },
  );

  it('tiene una pantalla por cada entrada del menú del administrador', () => {
    expect([...ADMIN_SCREENS]).toEqual([
      'reports',
      'agenda',
      'doctors',
      'prices',
      'comments',
      'receipts',
      'profile',
    ]);
    expect(tool().parameters).toMatchObject({
      properties: { screen: { enum: [...ADMIN_SCREENS] } },
      required: ['screen'],
      additionalProperties: false,
    });
  });

  it('donde hay algo que cambiar, dice que desde el asistente solo se consulta', async () => {
    for (const screen of [
      'doctors',
      'prices',
      'comments',
      'receipts',
    ] as const) {
      expect((await run(screen)).finalReply).toMatch(
        /[Dd]esde aquí solo puedo/,
      );
    }
  });

  it('nunca dice que hizo el cambio', async () => {
    for (const screen of ADMIN_SCREENS) {
      const reply = (await run(screen)).finalReply ?? '';

      expect(reply).not.toMatch(/ya (lo |la )?(cambi|actualic|guard|aprob)/i);
      expect(reply).not.toMatch(/\b(listo|hecho)\b/i);
    }
  });

  it.each([
    ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
    ['por WhatsApp con el número de su perfil', WHATSAPP_PHONE],
  ])('%s también deja el link: es lo que pidió', async (_where, context) => {
    const result = await run('profile', context);

    expect(result.links).toEqual([
      {
        label: 'Abrir mi perfil',
        url: 'http://localhost:4200/dashboard/perfil',
      },
    ]);
    expect(result.finalReply).toContain('"Mi perfil"');
    // Dice qué gana al vincular el número y qué ve mientras tanto.
    expect(result.finalReply).toContain(
      'Con tu número vinculado ahí te respondo por WhatsApp los cobros, los reportes y los doctores de la clínica; sin vincular, solo la agenda.',
    );
  });

  describe('por WhatsApp con solo el número de su perfil', () => {
    const LINK_IT =
      'Para consultarlo por WhatsApp, vincula este número desde "Mi perfil" de tu panel.';

    it.each<[AdminScreen, string]>([
      ['reports', '/dashboard'],
      ['doctors', '/dashboard/doctores'],
      ['comments', '/dashboard/comentarios'],
      ['receipts', '/dashboard/recibos'],
    ])(
      '%s: por ahí no ve esos datos, así que suma cómo consultarlos y el link a «Mi perfil»',
      async (screen, path) => {
        const result = await run(screen, WHATSAPP_PHONE);

        expect(result.links.map((link) => link.url)).toEqual([
          `http://localhost:4200${path}`,
          'http://localhost:4200/dashboard/perfil',
        ]);
        expect(result.finalReply).toContain(LINK_IT);
        expect(result.finalReply).toContain('Te dejo los links abajo.');
        expect(result.finalReply).not.toContain('Te dejo el link abajo.');
        expect(result.data).toEqual({ answered: true });
      },
    );

    it.each<AdminScreen>(['agenda', 'prices', 'profile'])(
      '%s no lo suma: la agenda y los precios los responde igual, y «Mi perfil» ya lo dice',
      async (screen) => {
        const result = await run(screen, WHATSAPP_PHONE);

        expect(result.links).toHaveLength(1);
        expect(result.finalReply).not.toContain('vincula este número');
        expect(result.finalReply).toContain('Te dejo el link abajo.');
      },
    );

    it.each([
      ['en su panel', WEB_SESSION],
      ['por WhatsApp con el número vinculado', WHATSAPP_LINKED],
    ])('%s no se lo pide: ahí ya ve esos datos', async (_where, context) => {
      for (const screen of ADMIN_SCREENS) {
        const result = await run(screen, context);

        expect(result.links).toHaveLength(1);
        expect(result.finalReply).not.toContain('vincula este número');
      }
    });

    it('lo dice en el idioma de la interfaz', async () => {
      const en = await run('reports', { ...WHATSAPP_PHONE, locale: 'en' });
      const pt = await run('doctors', { ...WHATSAPP_PHONE, locale: 'pt' });

      expect(en.finalReply).toBe(
        'The full reports, with their charts, are under "Home" in your panel. To ask me about it on WhatsApp, link this number from "My profile" in your panel. Here are the links below.',
      );
      expect(en.links.map((link) => link.label)).toEqual([
        'See the reports',
        'Open my profile',
      ]);
      expect(pt.finalReply).toContain(
        'Para consultar pelo WhatsApp, vincule este número em "Meu perfil" do seu painel. Deixo os links abaixo.',
      );
    });
  });

  // Un doctor al que el administrador le dio su permiso en el asistente: lo
  // del administrador está en un panel que su cuenta no abre.
  describe('para un doctor con el permiso de administrador', () => {
    const delegate: ChatActor = {
      kind: 'user',
      userId: 'doctor-1',
      role: UserRole.ODONTOLOGIST,
      patientId: null,
      adminAccess: true,
    };
    const asDelegate = (
      screen: AdminScreen,
      context = WEB_SESSION,
    ): Promise<ToolOutputWithLinks> =>
      tool().execute(
        delegate,
        { screen },
        context,
      ) as Promise<ToolOutputWithLinks>;

    it.each<[AdminScreen, string]>([
      ['reports', 'Inicio'],
      ['doctors', 'Doctores'],
      ['prices', 'Precios'],
      ['comments', 'Comentarios'],
      ['receipts', 'Recibos'],
    ])(
      '%s: le dice dónde se hace y con qué cuenta, sin link',
      async (screen, name) => {
        const result = await asDelegate(screen);

        expect(result).toBeInstanceOf(ToolOutputWithLinks);
        expect(result.links).toEqual([]);
        expect(result.finalReply).toBe(
          `Eso se hace en "${name}" del panel del administrador, al que se entra con la cuenta de la clínica. Desde aquí solo puedo consultarlo.`,
        );
        expect(result.data).toEqual({ answered: true });
      },
    );

    it.each<[AdminScreen, string, string, string]>([
      [
        'agenda',
        'Abrir la agenda',
        '/dashboard/agenda',
        'La agenda está en "Agenda" de tu panel. Te dejo el link abajo.',
      ],
      [
        'profile',
        'Abrir mi perfil',
        '/dashboard/perfil',
        'Tu cuenta y el asistente por WhatsApp están en "Mi perfil" de tu panel. Te dejo el link abajo.',
      ],
    ])(
      '%s: es una pantalla de su propio panel, y lleva el link',
      async (screen, label, path, reply) => {
        const result = await asDelegate(screen);

        expect(result.links).toEqual([
          { label, url: `http://localhost:4200${path}` },
        ]);
        expect(result.finalReply).toBe(reply);
      },
    );

    it('nunca le deja un link a una pantalla del administrador', async () => {
      const own = ['/dashboard/agenda', '/dashboard/perfil'];
      for (const context of [WEB_SESSION, WHATSAPP_LINKED, WHATSAPP_PHONE]) {
        for (const screen of ADMIN_SCREENS) {
          const { links } = await asDelegate(screen, context);

          for (const link of links) {
            expect(own).toContain(new URL(link.url).pathname);
          }
        }
      }
    });

    it('nunca dice que hizo el cambio', async () => {
      for (const screen of ADMIN_SCREENS) {
        const reply = (await asDelegate(screen)).finalReply ?? '';

        expect(reply).not.toMatch(/ya (lo |la )?(cambi|actualic|guard|aprob)/i);
        expect(reply).not.toMatch(/\b(listo|hecho)\b/i);
      }
    });

    // `profile` también: su guía lo manda ahí cuando pregunta por lo de la
    // clínica sin el número vinculado.
    it.each<AdminScreen>([
      'reports',
      'doctors',
      'comments',
      'receipts',
      'profile',
    ])(
      'por WhatsApp con solo el número de su perfil, %s: le dice que lo vincule y deja el link a «Mi perfil»',
      async (screen) => {
        const result = await asDelegate(screen, WHATSAPP_PHONE);

        expect(result.links).toEqual([
          {
            label: 'Abrir mi perfil',
            url: 'http://localhost:4200/dashboard/perfil',
          },
        ]);
        expect(result.finalReply).toBe(
          'Lo de la clínica entera (reportes, cobros, doctores) te lo respondo por WhatsApp solo con este número vinculado: vincúlalo desde "Mi perfil" de tu panel. Te dejo el link abajo.',
        );
      },
    );

    it('con solo el número de su perfil, la agenda y los precios responden lo de siempre', async () => {
      const agenda = await asDelegate('agenda', WHATSAPP_PHONE);
      const prices = await asDelegate('prices', WHATSAPP_PHONE);

      expect(agenda.finalReply).toBe(
        'La agenda está en "Agenda" de tu panel. Te dejo el link abajo.',
      );
      expect(agenda.links.map((link) => link.url)).toEqual([
        'http://localhost:4200/dashboard/agenda',
      ]);
      expect(prices.finalReply).toContain(
        '"Precios" del panel del administrador',
      );
      expect(prices.links).toEqual([]);
    });

    it('por WhatsApp con el número vinculado no se lo pide', async () => {
      for (const screen of ADMIN_SCREENS) {
        const result = await asDelegate(screen, WHATSAPP_LINKED);

        expect(result.finalReply).not.toContain('vincúlalo');
      }
    });

    it('responde en el idioma de la interfaz', async () => {
      const en = await asDelegate('prices', toolContext({ locale: 'en' }));
      const pt = await asDelegate('doctors', toolContext({ locale: 'pt' }));
      const enLink = await asDelegate('reports', {
        ...WHATSAPP_PHONE,
        locale: 'en',
      });
      const ptOwn = await asDelegate('agenda', toolContext({ locale: 'pt' }));

      expect(en.finalReply).toBe(
        'That is done under "Prices" in the administrator\'s panel, which you open with the clinic\'s account. From here I can only look it up.',
      );
      expect(pt.finalReply).toBe(
        'Isso se faz em "Doutores" do painel do administrador, que se abre com a conta da clínica. Por aqui só posso consultar.',
      );
      expect(enLink.finalReply).toBe(
        'I answer about the whole clinic (reports, payments, doctors) on WhatsApp only with this number linked: link it from "My profile" in your panel. Here is the link below.',
      );
      expect(ptOwn.finalReply).toBe(
        'A agenda está em "Agenda" do seu painel. Deixo o link abaixo.',
      );
    });
  });

  it('responde en el idioma de la interfaz', async () => {
    const en = await run('prices', toolContext({ locale: 'en' }));
    const pt = await run('comments', toolContext({ locale: 'pt' }));

    expect(en.links[0].label).toBe('Change prices');
    expect(en.finalReply).toBe(
      'Prices are changed under "Prices" in your panel: from here I can only look them up. Here is the link below.',
    );
    expect(pt.links[0].label).toBe('Revisar comentários');
    expect(pt.finalReply).toContain('Deixo o link abaixo.');
  });

  it('la dirección es fija: no lleva ningún dato', async () => {
    for (const screen of ADMIN_SCREENS) {
      const [link] = (await run(screen)).links;

      expect(new URL(link.url).search).toBe('');
      expect(link.url).not.toContain('admin-1');
    }
  });

  it('no propone nada ni depende de un interruptor', () => {
    expect(isProposalTool('admin_panel_link')).toBe(false);
    expect(toolFeatures('admin_panel_link')).toEqual([]);
  });

  describe('argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('pide una pantalla conocida', async () => {
      await expect(
        validator.validate(tool().argsDto, { screen: 'prices' }),
      ).resolves.toMatchObject({ ok: true });
      await expect(validator.validate(tool().argsDto, {})).resolves.toEqual({
        ok: false,
        fields: ['screen'],
      });
      await expect(
        validator.validate(tool().argsDto, { screen: 'pacientes' }),
      ).resolves.toEqual({ ok: false, fields: ['screen'] });
    });

    it.each(['doctorId', 'userId', 'url', 'path', 'price'])(
      'no acepta %s: la dirección la arma el servidor y aquí no se guarda nada',
      async (field) => {
        await expect(
          validator.validate(tool().argsDto, {
            screen: 'prices',
            [field]: 'otro',
          }),
        ).resolves.toEqual({ ok: false, fields: [field] });
      },
    );
  });
});
