/** GET /notifications/push/config */
export interface PushConfig {
  /** false si la API no tiene claves VAPID: los avisos están apagados. */
  enabled: boolean;
  publicKey: string | null;
}

/** POST /notifications/push/test */
export interface PushTestResult {
  delivered: number;
}
