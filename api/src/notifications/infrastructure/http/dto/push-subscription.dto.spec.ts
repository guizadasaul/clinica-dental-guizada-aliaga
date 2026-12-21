import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { SavePushSubscriptionDto } from './save-push-subscription.dto';
import { DeletePushSubscriptionDto } from './delete-push-subscription.dto';

const VALID = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFX', auth: 'tBHItJI5svbpez7KI4CCXg' },
};

const errorsOf = async (body: Record<string, unknown>) =>
  (await validate(plainToInstance(SavePushSubscriptionDto, body))).map(
    (e) => e.property,
  );

describe('SavePushSubscriptionDto', () => {
  it('acepta lo que manda PushSubscription.toJSON()', async () => {
    await expect(errorsOf(VALID)).resolves.toEqual([]);
    await expect(
      errorsOf({ ...VALID, expirationTime: 1767225600000 }),
    ).resolves.toEqual([]);
  });

  it.each([
    ['sin endpoint', { ...VALID, endpoint: undefined }, 'endpoint'],
    ['endpoint vacío', { ...VALID, endpoint: '' }, 'endpoint'],
    [
      'endpoint gigante',
      { ...VALID, endpoint: `https://a.com/${'x'.repeat(2100)}` },
      'endpoint',
    ],
    ['sin claves', { ...VALID, keys: undefined }, 'keys'],
    ['claves vacías', { ...VALID, keys: { p256dh: '', auth: 'x' } }, 'keys'],
    [
      'expirationTime no numérico',
      { ...VALID, expirationTime: 'mañana' },
      'expirationTime',
    ],
  ])('rechaza %s', async (_case, body, property) => {
    await expect(errorsOf(body)).resolves.toContain(property);
  });
});

describe('DeletePushSubscriptionDto', () => {
  it('exige el endpoint', async () => {
    const ok = await validate(
      plainToInstance(DeletePushSubscriptionDto, { endpoint: VALID.endpoint }),
    );
    const bad = await validate(plainToInstance(DeletePushSubscriptionDto, {}));

    expect(ok).toEqual([]);
    expect(bad.map((e) => e.property)).toEqual(['endpoint']);
  });
});
