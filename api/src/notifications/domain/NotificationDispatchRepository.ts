export const NotificationDispatchRepository = Symbol(
  'NotificationDispatchRepository',
);

export interface INotificationDispatchRepository {
  /**
   * Reserva un aviso programado antes de mandarlo: true la primera vez que se
   * pide esa clave, false si ya se había mandado (cron repetido, reinicio).
   */
  claim(dedupKey: string): Promise<boolean>;
  /** Olvida las reservas más viejas que `before`. Devuelve cuántas borró. */
  purgeBefore(before: Date): Promise<number>;
}
