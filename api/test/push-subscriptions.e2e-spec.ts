import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';

/** Avisos push de la app instalable (PWA): activar y desactivar. */

const DOMAIN = '@e2e-push.test';
const ENDPOINT = `https://fcm.googleapis.com/fcm/send/e2e-${randomUUID()}`;
const VAPID = {
  VAPID_PUBLIC_KEY: 'BClavePublicaDePrueba',
  VAPID_PRIVATE_KEY: 'clave-privada-de-prueba',
  VAPID_SUBJECT: 'mailto:clinica@e2e-push.test',
};

const subscription = (endpoint = ENDPOINT) => ({
  endpoint,
  expirationTime: null,
  keys: { p256dh: 'BNcRdreALRFX', auth: 'tBHItJI5svbpez7KI4CCXg' },
});

describe('Avisos push (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let anaId: string;
  let luisId: string;
  const verifier = new FakeAccessTokenVerifier();
  const previousEnv = { ...process.env };

  async function cleanup(): Promise<void> {
    // push_subscriptions cae por ON DELETE CASCADE.
    await prisma.users.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  }

  async function createUser(key: string, isActive = true): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role: 'patient',
        is_active: isActive,
      },
    });
    verifier.register(`token-${key}`, authUserId);
    return user.id;
  }

  const post = (body: object, token = 'token-ana') =>
    request(app.getHttpServer())
      .post('/notifications/push/subscriptions')
      .set('Authorization', `Bearer ${token}`)
      .set('User-Agent', 'Mozilla/5.0 (iPhone) e2e')
      .send(body);

  const devicesOf = (userId: string) =>
    prisma.push_subscriptions.findMany({ where: { user_id: userId } });

  beforeAll(async () => {
    Object.assign(process.env, VAPID);
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = moduleFixture.get(PrismaService);
    await cleanup();
    anaId = await createUser('ana');
    luisId = await createUser('luis');
    await createUser('baja', false);
  }, 60000);

  afterAll(async () => {
    await cleanup();
    await app.close();
    process.env = previousEnv;
  });

  it('GET config es público y da la clave para suscribirse', async () => {
    const res = await request(app.getHttpServer())
      .get('/notifications/push/config')
      .expect(200);

    expect(res.body).toEqual({
      enabled: true,
      publicKey: VAPID.VAPID_PUBLIC_KEY,
    });
  });

  it('sin sesión no se puede activar', async () => {
    await request(app.getHttpServer())
      .post('/notifications/push/subscriptions')
      .send(subscription())
      .expect(401);
  });

  it('activar guarda el dispositivo de la cuenta, con su navegador', async () => {
    await post(subscription()).expect(204);

    const devices = await devicesOf(anaId);
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
      endpoint: ENDPOINT,
      p256dh: 'BNcRdreALRFX',
      auth: 'tBHItJI5svbpez7KI4CCXg',
      user_agent: 'Mozilla/5.0 (iPhone) e2e',
    });
  });

  it('activar dos veces en el mismo dispositivo no lo duplica', async () => {
    await post(subscription()).expect(204);

    expect(await devicesOf(anaId)).toHaveLength(1);
  });

  it('otra cuenta que activa en el mismo dispositivo se lo queda', async () => {
    await post(subscription(), 'token-luis').expect(204);

    expect(await devicesOf(anaId)).toHaveLength(0);
    expect(await devicesOf(luisId)).toHaveLength(1);
  });

  it('desactivar no borra el dispositivo de otra cuenta', async () => {
    await request(app.getHttpServer())
      .delete('/notifications/push/subscriptions')
      .set('Authorization', 'Bearer token-ana')
      .send({ endpoint: ENDPOINT })
      .expect(204);
    expect(await devicesOf(luisId)).toHaveLength(1);

    await request(app.getHttpServer())
      .delete('/notifications/push/subscriptions')
      .set('Authorization', 'Bearer token-luis')
      .send({ endpoint: ENDPOINT })
      .expect(204);
    expect(await devicesOf(luisId)).toHaveLength(0);
  });

  it('rechaza un endpoint que no es de un servicio de push', async () => {
    await post(subscription('https://169.254.169.254/latest/meta-data')).expect(
      400,
    );
    await post(subscription('http://fcm.googleapis.com/fcm/send/x')).expect(
      400,
    );
  });

  it('rechaza campos de más o claves que faltan', async () => {
    await post({ ...subscription(), extra: 1 }).expect(400);
    await post({ endpoint: ENDPOINT }).expect(400);
  });

  it('una cuenta desactivada no puede activar avisos', async () => {
    await post(subscription(), 'token-baja').expect(403);
  });
});
