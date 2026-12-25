import { Injectable } from '@nestjs/common';
import { ADMIN_SCREENS, adminInPanel } from '../../application/admin-texts.js';
import type { AdminScreen } from '../../application/admin-texts.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { isAdmin, NOT_ADMIN } from './admin-common.js';
import { AdminPanelLinkArgsDto } from './dto/admin-tool-args.dto.js';
import { adminPanelLinks } from './panel-links.js';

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
  return (
    context.channel === ChatChannel.WHATSAPP &&
    !assuranceAtLeast(context.assurance, 'linked') &&
    NEEDS_LINKED_NUMBER.has(screen)
  );
}

/**
 * El administrador no cambia nada desde el asistente: precios, doctores,
 * comentarios y la numeración de recibos se cambian en su panel. Esta
 * herramienta no lee ni guarda nada: deja el link a esa pantalla y la
 * respuesta ya escrita, así el modelo no dice que hizo el cambio ni pide
 * los datos para hacerlo.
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
    if (!isAdmin(actor)) return Promise.resolve(NOT_ADMIN);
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
