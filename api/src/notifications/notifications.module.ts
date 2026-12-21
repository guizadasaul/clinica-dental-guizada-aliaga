import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { NotificationsCoreModule } from './notifications-core.module';
import { PushSubscriptionsService } from './application/push-subscriptions.service';
import { PushSubscriptionsController } from './infrastructure/http/push-subscriptions.controller';

/** Avisos push de la app instalable (PWA): los endpoints para activarlos. */
@Module({
  imports: [AuthModule, NotificationsCoreModule],
  controllers: [PushSubscriptionsController],
  providers: [PushSubscriptionsService],
})
export class NotificationsModule {}
