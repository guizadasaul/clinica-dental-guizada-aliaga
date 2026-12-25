import { Injectable } from '@nestjs/common';
import { ADMIN_SCREENS, adminInPanel } from '../../application/admin-texts.js';
import type { AdminScreen } from '../../application/admin-texts.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ChatTool, JsonSchema } from '../../domain/ChatTool.js';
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
    return Promise.resolve(
      new ToolOutputWithLinks(
        { answered: true },
        [SCREEN_LINK[args.screen](context.locale)],
        [],
        adminInPanel(args.screen, context.locale),
      ),
    );
  }
}

export const ADMIN_PANEL_TOOLS = [AdminPanelLinkTool];
