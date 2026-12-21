import type { push_subscriptions } from '@prisma/client';
import { PushSubscription } from '../../domain/PushSubscription.js';

export class PushSubscriptionMapper {
  static toDomain(record: push_subscriptions): PushSubscription {
    return new PushSubscription(
      record.id,
      record.user_id,
      record.endpoint,
      record.p256dh,
      record.auth,
    );
  }
}
