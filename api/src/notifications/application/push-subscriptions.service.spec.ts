import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { PushSubscriptionsService } from './push-subscriptions.service';
import type { UserNotifier } from './user-notifier.service';
import { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { UserRepository } from '../../auth/domain/UserRepository';
import type { SavePushSubscriptionData } from '../domain/PushSubscriptionRepository';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';

const user = (isActive = true) =>
  new User(
    'user-1',
    'auth-1',
    'ana@example.com',
    UserRole.PATIENT,
    'Ana',
    null,
    null,
    isActive,
    new Date(),
    new Date(),
  );

function setup(enabled = true) {
  const subscriptions = {
    save: jest.fn(),
    deleteForUser: jest.fn(),
    deleteByEndpoint: jest.fn(),
    findByUsers: jest.fn(),
  };
  const sender = {
    isEnabled: jest.fn().mockReturnValue(enabled),
    publicKey: jest.fn().mockReturnValue('BPublica'),
    send: jest.fn(),
  };
  const users = { findByAuthUserId: jest.fn().mockResolvedValue(user()) };
  const notifier = { notifyUsers: jest.fn().mockResolvedValue(2) };
  const service = new PushSubscriptionsService(
    subscriptions,
    sender,
    users as unknown as UserRepository,
    notifier as unknown as UserNotifier,
  );
  return { service, subscriptions, users, notifier };
}

const input = (endpoint = ENDPOINT) => ({
  endpoint,
  p256dh: 'clave',
  auth: 'secreto',
  userAgent: 'Mozilla/5.0',
});

describe('PushSubscriptionsService', () => {
  it('config: la clave pública solo si los avisos están encendidos', () => {
    expect(setup().service.config()).toEqual({
      enabled: true,
      publicKey: 'BPublica',
    });
    expect(setup(false).service.config()).toEqual({
      enabled: false,
      publicKey: null,
    });
  });

  it('guarda el dispositivo de la cuenta que inició sesión', async () => {
    const { service, subscriptions, users } = setup();

    await service.subscribe('auth-1', input());

    expect(users.findByAuthUserId).toHaveBeenCalledWith('auth-1');
    expect(subscriptions.save).toHaveBeenCalledWith({
      userId: 'user-1',
      endpoint: ENDPOINT,
      p256dh: 'clave',
      auth: 'secreto',
      userAgent: 'Mozilla/5.0',
    });
  });

  it('recorta un user-agent largo y guarda null si no vino', async () => {
    const { service, subscriptions } = setup();

    await service.subscribe('auth-1', {
      ...input(),
      userAgent: 'x'.repeat(400),
    });
    await service.subscribe('auth-1', { ...input(), userAgent: null });

    const saved = subscriptions.save.mock.calls as [SavePushSubscriptionData][];
    expect(saved[0][0].userAgent).toHaveLength(255);
    expect(saved[1][0].userAgent).toBeNull();
  });

  it('rechaza un endpoint que no es de un servicio de push (SSRF)', async () => {
    const { service, subscriptions } = setup();

    await expect(
      service.subscribe('auth-1', input('https://169.254.169.254/latest')),
    ).rejects.toThrow(BadRequestException);
    expect(subscriptions.save).not.toHaveBeenCalled();
  });

  it('una cuenta desactivada o sin fila no puede suscribirse', async () => {
    const { service, users, subscriptions } = setup();
    users.findByAuthUserId.mockResolvedValueOnce(user(false));
    await expect(service.subscribe('auth-1', input())).rejects.toThrow(
      ForbiddenException,
    );
    users.findByAuthUserId.mockResolvedValueOnce(null);
    await expect(service.subscribe('auth-1', input())).rejects.toThrow(
      ForbiddenException,
    );
    expect(subscriptions.save).not.toHaveBeenCalled();
  });

  it('con los avisos apagados responde 503', async () => {
    const { service } = setup(false);

    await expect(service.subscribe('auth-1', input())).rejects.toThrow(
      ServiceUnavailableException,
    );
    await expect(service.sendTest('auth-1')).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('desactivar borra solo el dispositivo de esa cuenta', async () => {
    const { service, subscriptions, users } = setup();

    await service.unsubscribe('auth-1', ENDPOINT);
    expect(subscriptions.deleteForUser).toHaveBeenCalledWith(
      'user-1',
      ENDPOINT,
    );

    users.findByAuthUserId.mockResolvedValueOnce(null);
    await service.unsubscribe('auth-x', ENDPOINT);
    expect(subscriptions.deleteForUser).toHaveBeenCalledTimes(1);
  });

  it('el aviso de prueba va a todos los dispositivos de la persona', async () => {
    const { service, notifier } = setup();

    await expect(service.sendTest('auth-1')).resolves.toEqual({ delivered: 2 });
    expect(notifier.notifyUsers).toHaveBeenCalledWith(
      ['user-1'],
      expect.objectContaining({ title: 'Avisos activados' }),
    );
  });
});
