import { UserNotifier } from './user-notifier.service';
import { PushSubscription } from '../domain/PushSubscription';
import type { PushMessage } from '../domain/PushMessage';

const MESSAGE: PushMessage = {
  title: 'Hola',
  body: 'Prueba',
  url: '/dashboard',
};

const device = (id: string, userId: string) =>
  new PushSubscription(
    id,
    userId,
    `https://fcm.googleapis.com/${id}`,
    'p',
    'a',
  );

function setup(enabled = true) {
  const subscriptions = {
    save: jest.fn(),
    deleteForUser: jest.fn(),
    deleteByEndpoint: jest.fn().mockResolvedValue(undefined),
    findByUsers: jest.fn().mockResolvedValue([]),
  };
  const sender = {
    isEnabled: jest.fn().mockReturnValue(enabled),
    publicKey: jest.fn(),
    send: jest.fn().mockResolvedValue('sent'),
  };
  const notifier = new UserNotifier(subscriptions, sender);
  return { notifier, subscriptions, sender };
}

describe('UserNotifier', () => {
  it('manda a todos los dispositivos de cada persona, sin repetir ni ids vacíos', async () => {
    const { notifier, subscriptions, sender } = setup();
    subscriptions.findByUsers.mockResolvedValue([
      device('a', 'user-1'),
      device('b', 'user-1'),
      device('c', 'user-2'),
    ]);

    await expect(
      notifier.notifyUsers(
        ['user-1', null, 'user-2', 'user-1', undefined],
        MESSAGE,
      ),
    ).resolves.toBe(3);

    expect(subscriptions.findByUsers).toHaveBeenCalledWith([
      'user-1',
      'user-2',
    ]);
    expect(sender.send).toHaveBeenCalledTimes(3);
    expect(sender.send).toHaveBeenCalledWith(device('a', 'user-1'), MESSAGE);
  });

  it('olvida los dispositivos que ya no existen y no los cuenta', async () => {
    const { notifier, subscriptions, sender } = setup();
    subscriptions.findByUsers.mockResolvedValue([
      device('a', 'user-1'),
      device('b', 'user-1'),
      device('c', 'user-1'),
    ]);
    sender.send
      .mockResolvedValueOnce('sent')
      .mockResolvedValueOnce('gone')
      .mockResolvedValueOnce('failed');

    await expect(notifier.notifyUsers(['user-1'], MESSAGE)).resolves.toBe(1);

    expect(subscriptions.deleteByEndpoint).toHaveBeenCalledTimes(1);
    expect(subscriptions.deleteByEndpoint).toHaveBeenCalledWith(
      'https://fcm.googleapis.com/b',
    );
  });

  it('sin destinatarios no consulta nada', async () => {
    const { notifier, subscriptions } = setup();

    await expect(
      notifier.notifyUsers([null, undefined], MESSAGE),
    ).resolves.toBe(0);
    expect(subscriptions.findByUsers).not.toHaveBeenCalled();
  });

  it('con los avisos apagados (sin claves VAPID) no hace nada', async () => {
    const { notifier, subscriptions } = setup(false);

    expect(notifier.isEnabled()).toBe(false);
    await expect(notifier.notifyUsers(['user-1'], MESSAGE)).resolves.toBe(0);
    expect(subscriptions.findByUsers).not.toHaveBeenCalled();
  });

  it('nunca lanza: si la base falla devuelve 0', async () => {
    const { notifier, subscriptions } = setup();
    subscriptions.findByUsers.mockRejectedValue(new Error('sin conexión'));

    await expect(notifier.notifyUsers(['user-1'], MESSAGE)).resolves.toBe(0);
  });

  it('nunca lanza aunque el error no sea un Error', async () => {
    const { notifier, subscriptions } = setup();
    subscriptions.findByUsers.mockRejectedValue('raro');

    await expect(notifier.notifyUsers(['user-1'], MESSAGE)).resolves.toBe(0);
  });
});
