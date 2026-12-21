import type { PushMessage } from './PushMessage';
import type { PushSubscription } from './PushSubscription';

export const PushSender = Symbol('PushSender');

/**
 * - `sent`: el servicio de push lo aceptó.
 * - `gone`: el dispositivo ya no existe (desinstaló, borró datos, revocó el
 *   permiso): hay que olvidar la suscripción.
 * - `failed`: error temporal o de configuración; la suscripción se conserva.
 */
export type PushSendResult = 'sent' | 'gone' | 'failed';

export interface IPushSender {
  /** false sin claves VAPID: los avisos quedan apagados sin romper nada. */
  isEnabled(): boolean;
  /** Clave pública VAPID que el navegador necesita para suscribirse. */
  publicKey(): string | null;
  send(
    subscription: PushSubscription,
    message: PushMessage,
  ): Promise<PushSendResult>;
}
