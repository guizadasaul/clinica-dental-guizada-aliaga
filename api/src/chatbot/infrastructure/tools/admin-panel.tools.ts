import { Injectable } from '@nestjs/common';
import {
  ADMIN_SCREENS,
  adminDelegateInPanel,
  adminInPanel,
  isDelegateOwnScreen,
} from '../../application/admin-texts.js';
import type { AdminScreen } from '../../application/admin-texts.js';
import { isAdminDelegate } from '../../domain/ChatActor.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { NOT_ADMIN, seesClinic } from './admin-common.js';
import { AdminPanelLinkArgsDto } from './dto/admin-tool-args.dto.js';
import { adminPanelLinks, panelLinks } from './panel-links.js';

const SCREEN_LINK: Record<AdminScreen, (locale: ChatLocale) => ChatLink> = {
  reports: (locale) => adminPanelLinks.reports(locale),
  agenda: (locale) => adminPanelLinks.agenda(locale),
  doctors: (locale) => adminPanelLinks.doctors(locale),
  prices: (locale) => adminPanelLinks.prices(locale),
  comments: (locale) => adminPanelLinks.comments(locale),
  receipts: (locale) => adminPanelLinks.receipts(locale),
  profile: (locale) => adminPanelLinks.profile(locale),
};

/**
 * Pantallas cuyos datos el asistente responde solo con la sesión o con el
 * número de WhatsApp vinculado (reportes y cobros, doctores, comentarios,
 * recibos). La agenda y los precios se responden igual sin vincular.
 */
const NEEDS_LINKED_NUMBER: ReadonlySet<AdminScreen> = new Set([
  'reports',
  'doctors',
  'comments',
  'receipts',
]);

/**
 * Por WhatsApp con solo el número de su perfil el administrador no ve esos
 * datos. Si pregunta por ellos, el modelo llega acá con la pantalla que le
 * pareció: la respuesta suma cómo consultarlo por WhatsApp y el link a «Mi
 * perfil», donde se vincula el número. No depende de que el modelo elija
 * `profile`.
 */
function mustLinkNumber(screen: AdminScreen, context: ToolContext): boolean {
  return byProfileNumberOnly(context) && NEEDS_LINKED_NUMBER.has(screen);
}

/** WhatsApp con solo el número del perfil: ahí no se ve lo de la clínica entera. */
function byProfileNumberOnly(context: ToolContext): boolean {
  return (
    context.channel === ChatChannel.WHATSAPP &&
    !assuranceAtLeast(context.assurance, 'linked')
  );
}

/**
 * Lo mismo para un doctor con el permiso de administrador. Su guía lo manda
 * acá con `profile` cuando pregunta por lo de la clínica sin el número
 * vinculado, así que esa pantalla también explica cómo vincularlo.
 */
function delegateMustLinkNumber(
  screen: AdminScreen,
  context: ToolContext,
): boolean {
  return (
    byProfileNumberOnly(context) &&
    (NEEDS_LINKED_NUMBER.has(screen) || screen === 'profile')
  );
}

/**
 * Los links para un doctor con el permiso de administrador: solo a las
 * pantallas que su cuenta abre (su agenda y su perfil). Las del administrador
 * no llevan link: la respuesta le dice dónde están y con qué cuenta se entra.
 */
function delegateLinks(
  screen: AdminScreen,
  locale: ChatLocale,
  linkNumber: boolean,
): ChatLink[] {
  if (linkNumber || screen === 'profile') return [panelLinks.profile(locale)];
  return isDelegateOwnScreen(screen) ? [panelLinks.agenda(locale)] : [];
}

/**
 * El administrador no cambia nada desde el asistente: precios, doctores,
 * comentarios y la numeración de recibos se cambian en su panel. Esta
 * herramienta no lee ni guarda nada: deja el link a esa pantalla y la
 * respuesta ya escrita, así el modelo no dice que hizo el cambio ni pide
 * los datos para hacerlo. A un doctor con el permiso de administrador le
 * responde lo mismo sin el link: esas pantallas no son de su panel.
 */
@Injectable()
export class AdminPanelLinkTool implements ChatTool<AdminPanelLinkArgsDto> {
  readonly name = 'admin_panel_link';
  readonly description =
    'Para cambiar algo o abrir una pantalla: aquí no se guarda nada; deja el botón y termina el turno. screen: prices; doctors (alta, invitación, edición, horario, baja, su WhatsApp); comments (aprobar o rechazar); receipts (numeración); reports; agenda; profile (su cuenta, vincular WhatsApp).';
  readonly parameters: JsonSchema = {
    type: 'object',
    properties: {
      screen: { type: 'string', enum: [...ADMIN_SCREENS] },
    },
    required: ['screen'],
    additionalProperties: false,
  };
  readonly argsDto = AdminPanelLinkArgsDto;

  execute(
    actor: ChatActor,
    args: AdminPanelLinkArgsDto,
    context: ToolContext,
  ): Promise<unknown> {
    if (!seesClinic(actor)) return Promise.resolve(NOT_ADMIN);
    if (isAdminDelegate(actor)) {
      const linkIt = delegateMustLinkNumber(args.screen, context);
      return Promise.resolve(
        new ToolOutputWithLinks(
          { answered: true },
          delegateLinks(args.screen, context.locale, linkIt),
          [],
          adminDelegateInPanel(args.screen, context.locale, linkIt),
        ),
      );
    }
    const linkNumber = mustLinkNumber(args.screen, context);
    const links = [SCREEN_LINK[args.screen](context.locale)];
    if (linkNumber) links.push(adminPanelLinks.profile(context.locale));
    return Promise.resolve(
      new ToolOutputWithLinks(
        { answered: true },
        links,
        [],
        adminInPanel(args.screen, context.locale, linkNumber),
      ),
    );
  }
}

export const ADMIN_PANEL_TOOLS = [AdminPanelLinkTool];
