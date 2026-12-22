import type { PushSubscription } from './PushSubscription';

export const PushSubscriptionRepository = Symbol('PushSubscriptionRepository');

export interface SavePushSubscriptionData {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}

export interface IPushSubscriptionRepository {
  /**
   * Guarda el dispositivo. Si el endpoint ya existía (de esta u otra cuenta
   * que usó el mismo dispositivo), pasa a este usuario con las claves nuevas.
   */
  save(data: SavePushSubscriptionData): Promise<void>;
  /** Borra el dispositivo solo si es de ese usuario. */
  deleteForUser(userId: string, endpoint: string): Promise<void>;
  /** El servicio de push dijo que ya no existe. */
  deleteByEndpoint(endpoint: string): Promise<void>;
  findByUsers(userIds: string[]): Promise<PushSubscription[]>;
}
