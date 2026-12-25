import type { ChatActionKind } from './ChatAction';
import type { ChatAttachment } from './ChatAttachment';
import type { ChatLink } from './ChatLink';
import type { ChatLocale } from './ChatLocale';
import type { ToolFeature } from './toolPermissions';

/** Quién confirma. Sale de la sesión de la petición, nunca de la propuesta. */
export interface ChatActionExecution {
  /** users.id del doctor. */
  userId: string;
  /** auth_user_id de Supabase (algunos servicios lo piden). */
  authUserId: string | null;
  locale: ChatLocale;
}

export interface ChatActionResult {
  /** Id de lo que se creó o cambió, para el registro. */
  ref: string | null;
  /** Botones para la tarjeta («Ver en la agenda»). */
  links: ChatLink[];
  /** Lo que queda a la vista después de confirmar (el QR para cobrar). */
  attachments?: ChatAttachment[];
}

/** El payload guardado no tiene la forma que el manejador espera. */
export class InvalidActionPayloadError extends Error {
  constructor(kind: string) {
    super(`Payload inválido para la acción ${kind}`);
    this.name = 'InvalidActionPayloadError';
  }
}

/**
 * Ejecuta una acción confirmada llamando al mismo servicio que usa el panel,
 * con sus mismas reglas. Vuelve a comprobar la forma del payload (lo escribió
 * el servidor, pero se leyó de la base) y deja pasar las excepciones del
 * servicio: ChatActionsService las traduce para la tarjeta.
 */
export interface ChatActionHandler {
  readonly kind: ChatActionKind;
  /**
   * El interruptor que, además del de las acciones, tiene que estar encendido
   * para proponer y para confirmar este tipo (la historia clínica tiene el
   * suyo). Si se apaga con una tarjeta a la vista, esa tarjeta ya no se
   * ejecuta.
   */
  readonly requires?: ToolFeature;
  execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult>;
  /**
   * La pantalla del panel donde esto mismo se hace a mano: es el botón de la
   * tarjeta cuando no se pudo guardar. `payload` puede faltar (se borra al
   * resolverse) o venir mal: nunca lanza.
   */
  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink;
}

/** Token multi-provider: cada archivo de manejadores aporta los suyos. */
export const CHAT_ACTION_HANDLERS = Symbol('CHAT_ACTION_HANDLERS');
