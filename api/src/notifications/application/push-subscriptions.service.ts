import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';
import type { User } from '../../auth/domain/User';
import { PushSender } from '../domain/PushSender';
import type { IPushSender } from '../domain/PushSender';
import { PushSubscriptionRepository } from '../domain/PushSubscriptionRepository';
import type { IPushSubscriptionRepository } from '../domain/PushSubscriptionRepository';
import { isAllowedPushEndpoint } from '../domain/push-endpoint';
import { UserNotifier } from './user-notifier.service';
import { testMessage } from './notification-messages';

export interface PushConfig {
  enabled: boolean;
  publicKey: string | null;
}

export interface SubscribeInput {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
}

/** Alta y baja de los dispositivos que reciben avisos (PWA). */
@Injectable()
export class PushSubscriptionsService {
  constructor(
    @Inject(PushSubscriptionRepository)
    private readonly subscriptions: IPushSubscriptionRepository,
    @Inject(PushSender) private readonly sender: IPushSender,
    @Inject(UserRepository) private readonly users: IUserRepository,
    private readonly notifier: UserNotifier,
  ) {}

  /** Público: el navegador necesita la clave VAPID para suscribirse. */
  config(): PushConfig {
    const enabled = this.sender.isEnabled();
    return { enabled, publicKey: enabled ? this.sender.publicKey() : null };
  }

  async subscribe(authUserId: string, input: SubscribeInput): Promise<void> {
    this.requireEnabled();
    if (!isAllowedPushEndpoint(input.endpoint)) {
      throw new BadRequestException(
        'Este navegador usa un servicio de avisos que no reconocemos',
      );
    }
    const user = await this.requireUser(authUserId);
    await this.subscriptions.save({
      userId: user.id,
      endpoint: input.endpoint,
      p256dh: input.p256dh,
      auth: input.auth,
      userAgent: input.userAgent?.slice(0, 255) || null,
    });
  }

  /** Al desactivar los avisos o al cerrar sesión en ese dispositivo. */
  async unsubscribe(authUserId: string, endpoint: string): Promise<void> {
    const user = await this.users.findByAuthUserId(authUserId);
    if (!user) return;
    await this.subscriptions.deleteForUser(user.id, endpoint);
  }

  /** «Enviar aviso de prueba» a todos los dispositivos de la persona. */
  async sendTest(authUserId: string): Promise<{ delivered: number }> {
    this.requireEnabled();
    const user = await this.requireUser(authUserId);
    const delivered = await this.notifier.notifyUsers([user.id], testMessage());
    return { delivered };
  }

  private requireEnabled(): void {
    if (!this.sender.isEnabled()) {
      throw new ServiceUnavailableException(
        'Los avisos no están disponibles por ahora',
      );
    }
  }

  private async requireUser(authUserId: string): Promise<User> {
    const user = await this.users.findByAuthUserId(authUserId);
    if (!user?.isActive) {
      throw new ForbiddenException('Tu cuenta no puede recibir avisos');
    }
    return user;
  }
}
