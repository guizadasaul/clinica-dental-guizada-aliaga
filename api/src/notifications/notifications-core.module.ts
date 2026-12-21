import { Module } from '@nestjs/common';
import { NotificationEvents } from './application/notification-events.service';
import { NotificationScheduler } from './application/notification-scheduler.service';
import { UserNotifier } from './application/user-notifier.service';
import { NotificationDispatchRepository } from './domain/NotificationDispatchRepository';
import { NotificationRecipientsRepository } from './domain/NotificationRecipientsRepository';
import { PushSender } from './domain/PushSender';
import { PushSubscriptionRepository } from './domain/PushSubscriptionRepository';
import { PrismaNotificationDispatchRepository } from './infrastructure/persistence/prisma-notification-dispatch.repository';
import { PrismaNotificationRecipientsRepository } from './infrastructure/persistence/prisma-notification-recipients.repository';
import { PrismaPushSubscriptionRepository } from './infrastructure/persistence/prisma-push-subscription.repository';
import { WebPushSender } from './infrastructure/web-push/web-push.sender';

/**
 * El envío de avisos push, sin endpoints HTTP: lo importan los módulos que
 * disparan avisos (citas, pagos, presupuestos, comentarios y también
 * AuthModule). Va separado de NotificationsModule porque ese importa
 * AuthModule por el guard, y AuthModule necesita NotificationEvents: juntos
 * serían un ciclo.
 */
@Module({
  providers: [
    UserNotifier,
    NotificationEvents,
    NotificationScheduler,
    { provide: PushSender, useClass: WebPushSender },
    {
      provide: PushSubscriptionRepository,
      useClass: PrismaPushSubscriptionRepository,
    },
    {
      provide: NotificationDispatchRepository,
      useClass: PrismaNotificationDispatchRepository,
    },
    {
      provide: NotificationRecipientsRepository,
      useClass: PrismaNotificationRecipientsRepository,
    },
  ],
  exports: [
    NotificationEvents,
    UserNotifier,
    PushSender,
    PushSubscriptionRepository,
  ],
})
export class NotificationsCoreModule {}
