import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { JsonSchema } from '../../domain/ChatTool.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { daysBetween } from './clinic-time.js';
import { withButtons } from './panel-links.js';

/**
 * Lo que comparten las herramientas del administrador. Además de la matriz de
 * permisos, cada una comprueba el rol al ejecutarse (defensa en profundidad).
 */
export const MAX_REPORT_DAYS = 366;

export const NOT_ADMIN = { error: 'not_admin' };
export const INVALID_RANGE = {
  error: 'invalid_range',
  note: 'Rango de hasta 366 días, con from <= to.',
};

export const REPORT_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {
    from: { type: 'string', description: 'YYYY-MM-DD' },
    to: {
      type: 'string',
      description: 'YYYY-MM-DD inclusive',
    },
    doctorId: {
      type: 'string',
      format: 'uuid',
      description: 'Opcional (ver list_doctors)',
    },
  },
  required: ['from', 'to'],
  additionalProperties: false,
};

export function isAdmin(actor: ChatActor): boolean {
  return actor.kind === 'user' && actor.role === UserRole.ADMIN;
}

export function validRange(
  from: string,
  to: string,
  maxDays = MAX_REPORT_DAYS,
): boolean {
  const days = daysBetween(from, to);
  return days >= 0 && days < maxDays;
}

export function round2(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * En la web, los datos van con el botón a la pantalla donde está eso. Por
 * WhatsApp el botón sería un link más en el mensaje: van solos.
 */
export function withPanelButtons(
  data: object,
  context: ToolContext | undefined,
  links: (locale: ChatLocale) => ChatLink[],
): unknown {
  return context?.channel === ChatChannel.WEB
    ? withButtons(data, links(context.locale))
    : data;
}
