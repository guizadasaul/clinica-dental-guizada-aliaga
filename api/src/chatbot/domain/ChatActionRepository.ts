import type {
  ChatAction,
  ChatActionResolution,
  NewChatActionData,
} from './ChatAction';

/**
 * Puerto de persistencia de las propuestas. Igual que ChatRepository, no hay
 * `findById` suelto: cada lectura y cada cambio identifica al dueño en la
 * misma consulta.
 */
export interface ChatActionRepository {
  create(data: NewChatActionData): Promise<ChatAction>;
  /** null si no existe o si es de otro usuario (el llamador no distingue). */
  findForUser(id: string, userId: string): Promise<ChatAction | null>;
  /** Las pendientes sin vencer del usuario, la más vieja primero. */
  findPendingForUser(userId: string, now: Date): Promise<ChatAction[]>;
  /** Las de una conversación creadas desde `since`, en orden (contexto del turno siguiente). */
  findForSessionSince(sessionId: string, since: Date): Promise<ChatAction[]>;
  /**
   * Reclamo atómico: pasa de pending a executing solo si sigue pendiente y
   * sin vencer. true si lo logró ESTA llamada; con dos confirmaciones a la
   * vez, una sola recibe true.
   */
  claim(id: string, userId: string, now: Date): Promise<boolean>;
  /** Cierra una acción reclamada y borra su payload. */
  resolve(id: string, resolution: ChatActionResolution): Promise<void>;
  /** pending → discarded. true si la descartó esta llamada. */
  discard(id: string, userId: string, now: Date): Promise<boolean>;
  /** Marca como vencidas las pendientes cuyo plazo pasó (de un usuario, o de todos). */
  expireStale(now: Date, userId?: string): Promise<number>;
  /** Las que quedaron en executing desde antes de `before` (la API se reinició a mitad). */
  failInterrupted(before: Date, now: Date): Promise<number>;
  /** Borra las resueltas antes de `date`. Cantidad borrada. */
  deleteResolvedBefore(date: Date): Promise<number>;
}

export const ChatActionRepository = Symbol('ChatActionRepository');
