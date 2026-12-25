import type { ChatChannel } from './ChatChannel';
import type { ChatLocale } from './ChatLocale';

/**
 * Cuánto se sabe de quien escribe, de menos a más:
 * - none: nadie identificado (visitante).
 * - phone: se lo reconoce solo porque su número de WhatsApp es el de una
 *   cuenta. Ese número nunca se verificó: lo escribió alguien en un perfil.
 * - linked: vinculó ese número con un código que pidió desde su sesión.
 * - session: sesión iniciada en la web (token verificado).
 */
export const CHANNEL_ASSURANCE = [
  'none',
  'phone',
  'linked',
  'session',
] as const;
export type ChannelAssurance = (typeof CHANNEL_ASSURANCE)[number];

/**
 * Por dónde y con qué certeza llega el turno. Lo arma el backend (canal +
 * autenticación), nunca el mensaje: decide qué herramientas existen para ese
 * turno y qué alcance tienen.
 */
export interface ToolContext {
  readonly channel: ChatChannel;
  readonly assurance: ChannelAssurance;
  /** Conversación del turno; las propuestas quedan atadas a ella. */
  readonly sessionId: string | null;
  readonly requestId: string | null;
  readonly locale: ChatLocale;
}

export function assuranceAtLeast(
  actual: ChannelAssurance,
  required: ChannelAssurance,
): boolean {
  return (
    CHANNEL_ASSURANCE.indexOf(actual) >= CHANNEL_ASSURANCE.indexOf(required)
  );
}
