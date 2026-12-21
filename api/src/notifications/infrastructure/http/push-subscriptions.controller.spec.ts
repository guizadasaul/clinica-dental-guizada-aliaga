import { GUARDS_METADATA } from '@nestjs/common/constants';
import { THROTTLER_LIMIT } from '@nestjs/throttler/dist/throttler.constants';
import { PushSubscriptionsController } from './push-subscriptions.controller';
import type { PushSubscriptionsService } from '../../application/push-subscriptions.service';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard';

const USER = { uid: 'auth-1' } as AuthenticatedUser;

describe('PushSubscriptionsController', () => {
  const service = {
    config: jest.fn().mockReturnValue({ enabled: true, publicKey: 'B' }),
    subscribe: jest.fn().mockResolvedValue(undefined),
    unsubscribe: jest.fn().mockResolvedValue(undefined),
    sendTest: jest.fn().mockResolvedValue({ delivered: 1 }),
  };
  const controller = new PushSubscriptionsController(
    service as unknown as PushSubscriptionsService,
  );
  const guardsOf = (method: keyof PushSubscriptionsController): unknown =>
    Reflect.getMetadata(
      GUARDS_METADATA,
      Reflect.get(PushSubscriptionsController.prototype, method),
    );

  beforeEach(() => jest.clearAllMocks());

  it('GET config es público', () => {
    expect(controller.config()).toEqual({ enabled: true, publicKey: 'B' });
    expect(guardsOf('config')).toBeUndefined();
  });

  it('POST subscriptions pasa el dispositivo y el user-agent de la sesión', async () => {
    await controller.subscribe(
      USER,
      {
        endpoint: 'https://fcm.googleapis.com/a',
        keys: { p256dh: 'clave', auth: 'secreto' },
      },
      'Mozilla/5.0',
    );

    expect(service.subscribe).toHaveBeenCalledWith('auth-1', {
      endpoint: 'https://fcm.googleapis.com/a',
      p256dh: 'clave',
      auth: 'secreto',
      userAgent: 'Mozilla/5.0',
    });
    expect(guardsOf('subscribe')).toEqual([SupabaseAuthGuard]);
  });

  it('sin user-agent manda null', async () => {
    await controller.subscribe(USER, {
      endpoint: 'https://fcm.googleapis.com/a',
      keys: { p256dh: 'clave', auth: 'secreto' },
    });

    const [, input] = service.subscribe.mock.calls[0] as [
      string,
      { userAgent: string | null },
    ];
    expect(input.userAgent).toBeNull();
  });

  it('DELETE subscriptions borra el dispositivo de la sesión', async () => {
    await controller.unsubscribe(USER, {
      endpoint: 'https://fcm.googleapis.com/a',
    });

    expect(service.unsubscribe).toHaveBeenCalledWith(
      'auth-1',
      'https://fcm.googleapis.com/a',
    );
    expect(guardsOf('unsubscribe')).toEqual([SupabaseAuthGuard]);
  });

  it('POST test con sesión y límite por minuto', async () => {
    await expect(controller.sendTest(USER)).resolves.toEqual({ delivered: 1 });
    expect(guardsOf('sendTest')).toEqual([SupabaseAuthGuard]);
    expect(
      Reflect.getMetadata(
        `${THROTTLER_LIMIT}default`,
        Reflect.get(PushSubscriptionsController.prototype, 'sendTest'),
      ),
    ).toBe(5);
  });
});
