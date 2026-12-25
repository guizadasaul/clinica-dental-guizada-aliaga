import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import {
  toolContext,
  WEB_SESSION,
  WHATSAPP_PHONE,
} from '../../application/testing/tool-contexts';
import type { ChatActor } from '../../domain/ChatActor';
import { ToolOutputWithLinks } from '../../domain/ChatLink';
import { isProposalTool, toolFeatures } from '../../domain/toolPermissions';
import { ClassValidatorToolArgsValidator } from './class-validator-tool-args.validator';
import { MY_PANEL_SCREENS } from './dto/patient-tool-args.dto';
import type { MyPanelScreen } from './dto/patient-tool-args.dto';
import { GetMyPanelLinkTool } from './patient-panel.tools';

const patient: ChatActor = {
  kind: 'user',
  userId: 'u-ana',
  role: UserRole.PATIENT,
  patientId: 'p-ana',
};

describe('get_my_panel_link: el botón a una pantalla del panel del paciente', () => {
  const tool = () => new GetMyPanelLinkTool();
  const run = (
    screen: MyPanelScreen,
    context = WEB_SESSION,
  ): Promise<ToolOutputWithLinks> =>
    tool().execute(
      patient,
      { screen },
      context,
    ) as Promise<ToolOutputWithLinks>;

  it.each<[MyPanelScreen, string, string]>([
    ['appointments', 'Ver mis citas', '/dashboard/citas'],
    ['treatments', 'Ver mis tratamientos', '/dashboard/tratamientos'],
    ['payments', 'Ver mis pagos', '/dashboard/pagos'],
    ['profile', 'Ver mis datos', '/dashboard/mis-datos'],
    ['guide', 'Abrir la guía', '/dashboard/guia'],
  ])('%s: deja el botón «%s»', async (screen, label, path) => {
    const result = await run(screen);

    expect(result).toBeInstanceOf(ToolOutputWithLinks);
    expect(result.links).toEqual([
      { label, url: `http://localhost:4200${path}` },
    ]);
    expect(result.finalReply).toBeNull();
    expect(result.data).toEqual({
      shows: expect.any(String) as string,
      buttons: [label],
      buttonsNote: expect.any(String) as string,
    });
  });

  it('tiene un botón para cada pantalla del menú del paciente', () => {
    expect([...MY_PANEL_SCREENS]).toEqual([
      'appointments',
      'treatments',
      'payments',
      'profile',
      'guide',
    ]);
  });

  it('le cuenta al modelo qué hay en esa pantalla, para que no invente opciones', async () => {
    const payments = (await run('payments')).data as { shows: string };
    const profile = (await run('profile')).data as { shows: string };

    expect(payments.shows).toContain('el recibo de cada pago');
    expect(profile.shows).toContain('vincular su WhatsApp');
    expect(profile.shows).toContain('su teléfono y su correo');
  });

  it('la dirección es la misma para todos: no lleva ningún dato del paciente', async () => {
    const [link] = (await run('payments')).links;

    expect(link.url).not.toContain('p-ana');
    expect(link.url).not.toContain('u-ana');
    expect(new URL(link.url).search).toBe('');
  });

  it('por WhatsApp también deja el link: es lo que pidió', async () => {
    const result = await run('guide', WHATSAPP_PHONE);

    expect(result.links).toHaveLength(1);
  });

  it('el botón va en el idioma de la interfaz', async () => {
    expect(
      (await run('appointments', toolContext({ locale: 'en' }))).links[0].label,
    ).toBe('See my appointments');
    expect(
      (await run('profile', toolContext({ locale: 'pt' }))).links[0].label,
    ).toBe('Ver meus dados');
  });

  it('no propone nada ni depende de un interruptor', () => {
    expect(isProposalTool('get_my_panel_link')).toBe(false);
    expect(toolFeatures('get_my_panel_link')).toEqual([]);
  });

  describe('argumentos', () => {
    const validator = new ClassValidatorToolArgsValidator();

    it('pide una pantalla conocida', async () => {
      await expect(
        validator.validate(tool().argsDto, { screen: 'payments' }),
      ).resolves.toMatchObject({ ok: true });
      await expect(validator.validate(tool().argsDto, {})).resolves.toEqual({
        ok: false,
        fields: ['screen'],
      });
      await expect(
        validator.validate(tool().argsDto, { screen: 'agenda' }),
      ).resolves.toEqual({ ok: false, fields: ['screen'] });
    });

    it.each(['patientId', 'userId', 'url', 'path'])(
      'no acepta %s: la dirección la arma el servidor',
      async (field) => {
        await expect(
          validator.validate(tool().argsDto, {
            screen: 'payments',
            [field]: 'otro',
          }),
        ).resolves.toEqual({ ok: false, fields: [field] });
      },
    );
  });
});
