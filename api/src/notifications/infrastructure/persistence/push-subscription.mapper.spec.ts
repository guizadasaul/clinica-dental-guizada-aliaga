import { PushSubscriptionMapper } from './push-subscription.mapper';
import { PushSubscription } from '../../domain/PushSubscription';

describe('PushSubscriptionMapper', () => {
  it('toDomain deja afuera el user-agent y las fechas', () => {
    expect(
      PushSubscriptionMapper.toDomain({
        id: 'sub-1',
        user_id: 'user-1',
        endpoint: 'https://web.push.apple.com/x',
        p256dh: 'clave',
        auth: 'secreto',
        user_agent: 'Safari',
        created_at: new Date(),
        last_seen_at: new Date(),
      }),
    ).toEqual(
      new PushSubscription(
        'sub-1',
        'user-1',
        'https://web.push.apple.com/x',
        'clave',
        'secreto',
      ),
    );
  });
});
