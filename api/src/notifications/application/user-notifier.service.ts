import { Inject, Injectable, Logger } from '@nestjs/common';
import { PushSender } from '../domain/PushSender';
import type { IPushSender } from '../domain/PushSender';
import { PushSubscriptionRepository } from '../domain/PushSubscriptionRepository';
import type { IPushSubscriptionRepository } from '../domain/PushSubscriptionRepository';
import type { PushMessage } from '../domain/PushMessage';

/**
 * Manda un aviso push a todos los dispositivos de unas personas. Nunca lanza:
 * un aviso que no sale no puede romper la reserva, el pago ni nada de lo que
 * lo disparó. Los dispositivos que ya no existen se olvidan.
 */
@Injectable()
export class UserNotifier {
  private readonly logger = new Logger(UserNotifier.name);

  constructor(
    @Inject(PushSubscriptionRepository)
    private readonly subscriptions: IPushSubscriptionRepository,
    @Inject(PushSender) private readonly sender: IPushSender,
  ) {}

  isEnabled(): boolean {
    return this.sender.isEnabled();
  }

  /** Devuelve a cuántos dispositivos llegó. Ignora los ids vacíos y repetidos. */
  async notifyUsers(
    userIds: ReadonlyArray<string | null | undefined>,
    message: PushMessage,
  ): Promise<number> {
    const ids = [...new Set(userIds.filter((id): id is string => !!id))];
    if (ids.length === 0 || !this.sender.isEnabled()) {
      return 0;
    }
    try {
      const devices = await this.subscriptions.findByUsers(ids);
      const results = await Promise.all(
        devices.map(async (device) => {
          const result = await this.sender.send(device, message);
          if (result === 'gone') {
            await this.subscriptions.deleteByEndpoint(device.endpoint);
          }
          return result;
        }),
      );
      return results.filter((result) => result === 'sent').length;
    } catch (error) {
      this.logger.error(
        `No se pudo mandar el aviso "${message.title}"`,
        error instanceof Error ? error.stack : String(error),
      );
      return 0;
    }
  }
}
