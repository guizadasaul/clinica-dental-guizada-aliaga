import { PrismaPushSubscriptionRepository } from './prisma-push-subscription.repository';
import { PushSubscription } from '../../domain/PushSubscription';
import type { PrismaService } from '../../../shared/prisma/prisma.service';

describe('PrismaPushSubscriptionRepository', () => {
  const prismaMock = {
    push_subscriptions: {
      upsert: jest.fn(),
      deleteMany: jest.fn(),
      findMany: jest.fn(),
    },
  };
  const repo = new PrismaPushSubscriptionRepository(
    prismaMock as unknown as PrismaService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('save: upsert por endpoint; si ya existía pasa a esta cuenta', async () => {
    await repo.save({
      userId: 'user-1',
      endpoint: 'https://fcm.googleapis.com/a',
      p256dh: 'clave',
      auth: 'secreto',
      userAgent: null,
    });

    const [[args]] = prismaMock.push_subscriptions.upsert.mock.calls as [
      [
        {
          where: unknown;
          create: unknown;
          update: Record<string, unknown>;
        },
      ],
    ];
    expect(args.where).toEqual({ endpoint: 'https://fcm.googleapis.com/a' });
    expect(args.create).toEqual({
      user_id: 'user-1',
      endpoint: 'https://fcm.googleapis.com/a',
      p256dh: 'clave',
      auth: 'secreto',
      user_agent: null,
    });
    expect(args.update).toMatchObject({ user_id: 'user-1', p256dh: 'clave' });
    expect(args.update.last_seen_at).toBeInstanceOf(Date);
  });

  it('deleteForUser solo borra el dispositivo de esa cuenta', async () => {
    await repo.deleteForUser('user-1', 'https://fcm.googleapis.com/a');

    expect(prismaMock.push_subscriptions.deleteMany).toHaveBeenCalledWith({
      where: { user_id: 'user-1', endpoint: 'https://fcm.googleapis.com/a' },
    });
  });

  it('deleteByEndpoint borra el dispositivo que ya no existe', async () => {
    await repo.deleteByEndpoint('https://fcm.googleapis.com/a');

    expect(prismaMock.push_subscriptions.deleteMany).toHaveBeenCalledWith({
      where: { endpoint: 'https://fcm.googleapis.com/a' },
    });
  });

  it('findByUsers trae solo cuentas activas y las mapea al dominio', async () => {
    prismaMock.push_subscriptions.findMany.mockResolvedValue([
      {
        id: 'sub-1',
        user_id: 'user-1',
        endpoint: 'https://fcm.googleapis.com/a',
        p256dh: 'clave',
        auth: 'secreto',
        user_agent: null,
        created_at: new Date(),
        last_seen_at: new Date(),
      },
    ]);

    await expect(repo.findByUsers(['user-1'])).resolves.toEqual([
      new PushSubscription(
        'sub-1',
        'user-1',
        'https://fcm.googleapis.com/a',
        'clave',
        'secreto',
      ),
    ]);
    expect(prismaMock.push_subscriptions.findMany).toHaveBeenCalledWith({
      where: { user_id: { in: ['user-1'] }, users: { is_active: true } },
    });
  });
});
