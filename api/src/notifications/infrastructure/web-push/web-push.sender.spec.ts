import webpush, { WebPushError } from 'web-push';
import { WebPushSender, toNgswPayload } from './web-push.sender';
import { PushSubscription } from '../../domain/PushSubscription';
import type { PushMessage } from '../../domain/PushMessage';

jest.mock('web-push', () => {
  class FakeWebPushError extends Error {
    constructor(
      message: string,
      readonly statusCode: number,
    ) {
      super(message);
    }
  }
  const sendNotification = jest.fn();
  return {
    __esModule: true,
    default: { sendNotification },
    sendNotification,
    WebPushError: FakeWebPushError,
  };
});

const sendNotification = webpush.sendNotification as jest.Mock;
const FakeError = WebPushError as unknown as new (
  message: string,
  statusCode: number,
) => Error;

const DEVICE = new PushSubscription(
  'sub-1',
  'user-1',
  'https://fcm.googleapis.com/fcm/send/abc',
  'clave',
  'secreto',
);
const MESSAGE: PushMessage = {
  title: 'Nueva cita reservada',
  body: 'Juan Pérez · Mañana a las 10:30',
  url: '/dashboard?seccion=schedule',
  tag: 'appointment-1',
  urgency: 'high',
};

const VAPID_ENV = {
  VAPID_PUBLIC_KEY: 'BPublica',
  VAPID_PRIVATE_KEY: 'privada',
  VAPID_SUBJECT: 'mailto:clinica@example.com',
};

describe('WebPushSender', () => {
  const original = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    Object.assign(process.env, VAPID_ENV);
  });

  afterEach(() => {
    process.env = { ...original };
  });

  it('con las tres claves está encendido y expone la pública', () => {
    const sender = new WebPushSender();

    expect(sender.isEnabled()).toBe(true);
    expect(sender.publicKey()).toBe('BPublica');
  });

  it.each(['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'])(
    'sin %s queda apagado y no manda nada',
    async (name) => {
      delete process.env[name];
      const sender = new WebPushSender();

      expect(sender.isEnabled()).toBe(false);
      expect(sender.publicKey()).toBeNull();
      await expect(sender.send(DEVICE, MESSAGE)).resolves.toBe('failed');
      expect(sendNotification).not.toHaveBeenCalled();
    },
  );

  it('un subject que Apple rechazaría deja los avisos apagados', () => {
    process.env['VAPID_SUBJECT'] = 'clinica@example.com';
    const sender = new WebPushSender();

    expect(sender.isEnabled()).toBe(false);
    expect(sender.isEnabled()).toBe(false);
  });

  it('manda el aviso cifrado con VAPID, TTL de un día y su urgencia', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });

    await expect(new WebPushSender().send(DEVICE, MESSAGE)).resolves.toBe(
      'sent',
    );

    expect(sendNotification).toHaveBeenCalledWith(
      {
        endpoint: DEVICE.endpoint,
        keys: { p256dh: 'clave', auth: 'secreto' },
      },
      toNgswPayload(MESSAGE),
      {
        vapidDetails: {
          publicKey: 'BPublica',
          privateKey: 'privada',
          subject: 'mailto:clinica@example.com',
        },
        TTL: 86_400,
        urgency: 'high',
        timeout: 10_000,
      },
    );
  });

  it('sin urgencia va como normal', async () => {
    sendNotification.mockResolvedValue({ statusCode: 201 });

    await new WebPushSender().send(DEVICE, { ...MESSAGE, urgency: undefined });

    const [[, , options]] = sendNotification.mock.calls as [
      [unknown, unknown, { urgency: string }],
    ];
    expect(options.urgency).toBe('normal');
  });

  it.each([404, 410])(
    'HTTP %i: el dispositivo ya no existe',
    async (status) => {
      sendNotification.mockRejectedValue(new FakeError('gone', status));

      await expect(new WebPushSender().send(DEVICE, MESSAGE)).resolves.toBe(
        'gone',
      );
    },
  );

  it('otro error del servicio de push o de red: falla sin lanzar', async () => {
    sendNotification.mockRejectedValueOnce(new FakeError('lento', 429));
    sendNotification.mockRejectedValueOnce(new Error('ECONNRESET'));
    sendNotification.mockRejectedValueOnce('raro');
    const sender = new WebPushSender();

    await expect(sender.send(DEVICE, MESSAGE)).resolves.toBe('failed');
    await expect(sender.send(DEVICE, MESSAGE)).resolves.toBe('failed');
    await expect(sender.send(DEVICE, MESSAGE)).resolves.toBe('failed');
  });

  describe('toNgswPayload', () => {
    it('lo que muestra el service worker de Angular y adónde lleva el toque', () => {
      expect(JSON.parse(toNgswPayload(MESSAGE))).toEqual({
        notification: {
          title: 'Nueva cita reservada',
          body: 'Juan Pérez · Mañana a las 10:30',
          icon: '/icons/icon-192.png',
          badge: '/icons/badge-96.png',
          lang: 'es',
          tag: 'appointment-1',
          renotify: true,
          data: {
            url: '/dashboard?seccion=schedule',
            onActionClick: {
              default: {
                operation: 'navigateLastFocusedOrOpen',
                url: '/dashboard?seccion=schedule',
              },
            },
          },
        },
      });
    });

    it('sin tag no manda renotify (el navegador lo rechaza)', () => {
      const payload = JSON.parse(
        toNgswPayload({ ...MESSAGE, tag: undefined }),
      ) as { notification: Record<string, unknown> };

      expect(payload.notification.tag).toBeUndefined();
      expect(payload.notification.renotify).toBeUndefined();
    });
  });
});
