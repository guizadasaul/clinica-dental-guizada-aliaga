import { ChatChannel } from '../../domain/ChatChannel';
import type { ToolContext } from '../../domain/ToolContext';

/**
 * Contextos de turno para los tests: por dónde llega el mensaje y con qué
 * certeza se sabe quién escribe. Por defecto, la sesión iniciada en la web.
 */
export function toolContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    channel: ChatChannel.WEB,
    assurance: 'session',
    sessionId: 'session-1',
    requestId: 'req-1',
    locale: 'es',
    ...overrides,
  };
}

/** Usuario con sesión iniciada en la web. */
export const WEB_SESSION = toolContext();

/** Visitante de la página pública. */
export const WEB_PUBLIC = toolContext({ assurance: 'none' });

/** WhatsApp, número que el usuario vinculó con un código. */
export const WHATSAPP_LINKED = toolContext({
  channel: ChatChannel.WHATSAPP,
  assurance: 'linked',
});

/** WhatsApp, número que solo coincide con el del perfil. */
export const WHATSAPP_PHONE = toolContext({
  channel: ChatChannel.WHATSAPP,
  assurance: 'phone',
});
