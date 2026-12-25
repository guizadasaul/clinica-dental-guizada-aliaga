import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { UserRepository } from '../src/auth/domain/UserRepository';
import { UserRole } from '../src/auth/domain/value-objects/UserRole';
import { ActorResolver } from '../src/chatbot/application/actor-resolver';
import { ChannelLinkingService } from '../src/chatbot/application/channel-linking.service';
import { textResponse } from '../src/chatbot/application/testing/fake-llm.provider';
import {
  WHATSAPP_REPLIES,
  WhatsappInboundService,
} from '../src/chatbot/application/whatsapp-inbound.service';
import { LlmProvider } from '../src/chatbot/domain/LlmProvider';
import { WhatsappSender } from '../src/chatbot/domain/WhatsappSender';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';
import { ScriptedLlmProvider } from './support/scripted-llm.provider';

/**
 * El asistente por WhatsApp de un doctor, de punta a punta contra Postgres
 * real: lo vincula desde su sesión, el administrador se lo desactiva (y con
 * eso pierde el número vinculado) y un vínculo sin uso vence. El modelo es
 * un guion: ninguna prueba llama a un servicio de afuera.
 */
// Dominio y teléfonos propios: las suites e2e corren en paralelo.
const DOMAIN = '@e2e-wa-access.test';
const PHONE_PROFILE = '+59171900101';
const PHONE_LINKED = '+59171900102';
const PHONE_STALE = '+59171900103';
const PHONE_RECENT = '+59171900104';
const PHONES = [PHONE_PROFILE, PHONE_LINKED, PHONE_STALE, PHONE_RECENT];
const DAY_MS = 24 * 60 * 60 * 1000;
const DISABLED_MESSAGE =
  'El administrador desactivó el asistente por WhatsApp para tu cuenta';

interface WhatsappStatus {
  enabled: boolean;
  link: { id: string; number: string; verifiedAt: string } | null;
  clinicalRecord: boolean;
}
/** Sin número vinculado y con la historia clínica apagada, como arranca. */
const NOT_LINKED = { link: null, clinicalRecord: false };

describe('Asistente por WhatsApp del doctor: vincular, baja y vencimiento (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let inbound: WhatsappInboundService;
  let actors: ActorResolver;
  let linking: ChannelLinkingService;
  const verifier = new FakeAccessTokenVerifier();
  const llm = new ScriptedLlmProvider();
  const sent: Array<{ to: string; text: string }> = [];
  const ids: Record<string, string> = {};
  let messageCount = 0;

  async function cleanup(): Promise<void> {
    const users = await prisma.users.findMany({
      where: { email: { endsWith: DOMAIN } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    await prisma.chat_sessions.deleteMany({
      where: { user_id: { in: userIds } },
    });
    await prisma.patients.deleteMany({ where: { user_id: { in: userIds } } });
    // Vínculos y códigos caen en cascada con el usuario.
    await prisma.users.deleteMany({ where: { id: { in: userIds } } });
    await prisma.chat_link_attempts.deleteMany({
      where: { external_id: { in: PHONES } },
    });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
    phone: string | null = null,
  ): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: key,
        phone,
      },
    });
    verifier.register(`token-wa-${key}`, authUserId);
    ids[key] = user.id;
    return user.id;
  }

  /**
   * La base admite un solo administrador (idx_one_admin_user) y otra suite ya
   * crea el suyo: acá es un doctor al que el guard ve como administrador.
   */
  async function createAdmin(): Promise<void> {
    const id = await createUser('admin', 'odontologist');
    const users = app.get<UserRepository>(UserRepository);
    const find = users.findByAuthUserId.bind(
      users,
    ) as UserRepository['findByAuthUserId'];
    jest.spyOn(users, 'findByAuthUserId').mockImplementation(async (uid) => {
      const user = await find(uid);
      return user?.id === id
        ? Object.assign(user, { role: UserRole.ADMIN })
        : user;
    });
  }

  type Who = 'admin' | 'doctor' | 'other' | 'patient';

  function call(method: 'get' | 'patch' | 'post', path: string, who?: Who) {
    const req = request(app.getHttpServer())[method](path);
    return who ? req.set('Authorization', `Bearer token-wa-${who}`) : req;
  }

  function assistantPath(key: string): string {
    return `/admin/doctors/${ids[key]}/whatsapp-assistant`;
  }

  async function myStatus(who: Who = 'doctor'): Promise<WhatsappStatus> {
    const res = await call('get', '/chat/channel-links/whatsapp', who).expect(
      200,
    );
    return res.body as WhatsappStatus;
  }

  /** Un mensaje de WhatsApp desde ese número; devuelve lo que se le contestó. */
  async function whatsapp(from: string, text: string): Promise<string> {
    sent.length = 0;
    messageCount += 1;
    await inbound.process({
      messageId: `wamid.wa-access-${messageCount}`,
      from: from.replace('+', ''),
      timestamp: new Date(),
      type: 'text',
      text,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(from);
    return sent[0].text;
  }

  async function linkNumber(number: string): Promise<string> {
    const res = await call('post', '/chat/channel-links/whatsapp', 'doctor');
    expect(res.status).toBe(201);
    const { command } = res.body as { command: string };
    return whatsapp(number, command);
  }

  /** Códigos pedidos y todavía sin usar (el ya canjeado queda hasta la limpieza nocturna). */
  function pendingCodes(key: string): Promise<number> {
    return prisma.chat_link_codes.count({
      where: { user_id: ids[key], used_at: null },
    });
  }

  function activeLinks(key: string) {
    return prisma.chat_channel_identities.findMany({
      where: { user_id: ids[key], revoked_at: null },
    });
  }

  beforeAll(async () => {
    process.env['CHATBOT_ENABLED'] = 'true';
    process.env['WHATSAPP_ENABLED'] = 'true';
    process.env['THROTTLE_CHAT_LINK_CODES_PER_HOUR'] = '1000';
    delete process.env['CHAT_LINK_MAX_IDLE_DAYS'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .overrideProvider(LlmProvider)
      .useValue(llm)
      .overrideProvider(WhatsappSender)
      .useValue({
        sendText: (to: string, text: string) => {
          sent.push({ to, text });
          return Promise.resolve();
        },
        sendImage: () => Promise.resolve(),
      })
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    // Una dirección fija: con un puerto nuevo por pedido, en la Mac del CI a
    // veces contesta otro programa que ya lo usa en 127.0.0.1.
    await app.listen(0, '127.0.0.1');
    prisma = app.get(PrismaService);
    inbound = app.get(WhatsappInboundService);
    actors = app.get(ActorResolver);
    linking = app.get(ChannelLinkingService);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    await cleanup();

    await createAdmin();
    await createUser('doctor', 'odontologist', PHONE_PROFILE);
    await createUser('other', 'odontologist');
    const patientUser = await createUser('patient', 'patient');
    await prisma.patients.create({
      data: {
        user_id: patientUser,
        first_name: 'Paula',
        last_name_paternal: 'Acceso',
      },
    });
  });

  afterAll(async () => {
    await cleanup();
    delete process.env['WHATSAPP_ENABLED'];
    jest.restoreAllMocks();
    await app.close();
  });

  describe('quién puede activarlo o desactivarlo', () => {
    it('sin sesión responde 401', async () => {
      await call('get', assistantPath('doctor')).expect(401);
      await call('patch', assistantPath('doctor'))
        .send({ enabled: false })
        .expect(401);
    });

    it.each<[Who]>([['doctor'], ['other'], ['patient']])(
      '%s no es el administrador: 403, y no cambia nada',
      async (who) => {
        await call('get', assistantPath('doctor'), who).expect(403);
        await call('patch', assistantPath('doctor'), who)
          .send({ enabled: false })
          .expect(403);

        const row = await prisma.users.findUniqueOrThrow({
          where: { id: ids['doctor'] },
        });
        expect(row.chat_whatsapp_enabled).toBe(true);
      },
    );

    it.each([[{}], [{ enabled: 'false' }], [{ enabled: 0 }]])(
      'un cuerpo inválido (%j) responde 400',
      async (body) => {
        await call('patch', assistantPath('doctor'), 'admin')
          .send(body)
          .expect(400);
      },
    );

    it('solo aplica a doctores: un paciente, alguien que no existe o un id mal escrito no', async () => {
      await call('patch', assistantPath('patient'), 'admin')
        .send({ enabled: false })
        .expect(404);
      await call(
        'patch',
        `/admin/doctors/${randomUUID()}/whatsapp-assistant`,
        'admin',
      )
        .send({ enabled: false })
        .expect(404);
      await call(
        'get',
        '/admin/doctors/no-es-un-id/whatsapp-assistant',
        'admin',
      ).expect(400);

      const patient = await prisma.users.findUniqueOrThrow({
        where: { id: ids['patient'] },
      });
      expect(patient.chat_whatsapp_enabled).toBe(true);
    });
  });

  describe('el recorrido completo de un doctor', () => {
    it('empieza activado y sin número vinculado', async () => {
      await expect(myStatus()).resolves.toEqual({
        ...NOT_LINKED,
        enabled: true,
      });
      const res = await call('get', assistantPath('doctor'), 'admin').expect(
        200,
      );
      expect(res.body).toEqual({ ...NOT_LINKED, enabled: true });
    });

    it('vincula su número con el código y el asistente le dice qué puede preguntar', async () => {
      const reply = await linkNumber(PHONE_LINKED);

      expect(reply).toBe(WHATSAPP_REPLIES.linkedDoctor);
      const status = await myStatus();
      expect(status.enabled).toBe(true);
      // Nunca el número completo: solo los últimos dígitos.
      expect(status.link?.number).toBe('•••• 0102');
      await expect(
        actors.fromChannelSender('whatsapp', PHONE_LINKED),
      ).resolves.toMatchObject({
        actor: { userId: ids['doctor'], role: UserRole.ODONTOLOGIST },
        match: 'linked',
      });
    });

    it('desde el número vinculado lo atiende el asistente, como doctor, y queda anotado el uso', async () => {
      const fake = llm.script([textResponse('Hoy tienes 2 pacientes.')]);

      const reply = await whatsapp(PHONE_LINKED, '¿Cuántos pacientes tengo?');

      expect(reply).toBe('Hoy tienes 2 pacientes.');
      expect(fake.requests).toHaveLength(1);
      expect(fake.requests[0].tools.map((tool) => tool.name)).toContain(
        'get_my_agenda',
      );
      const [link] = await activeLinks('doctor');
      expect(link.last_used_at).not.toBeNull();
    });

    it('el administrador ve el estado y el número enmascarado', async () => {
      const res = await call('get', assistantPath('doctor'), 'admin').expect(
        200,
      );

      expect(res.body).toMatchObject({
        enabled: true,
        link: { number: '•••• 0102' },
      });
      expect(JSON.stringify(res.body)).not.toContain('71900102');
    });

    it('al desactivarlo, el doctor pierde el número vinculado y los códigos que tenía pedidos', async () => {
      const pending = await call(
        'post',
        '/chat/channel-links/whatsapp',
        'doctor',
      ).expect(201);
      const { command } = pending.body as { command: string };

      const res = await call('patch', assistantPath('doctor'), 'admin')
        .send({ enabled: false })
        .expect(200);

      expect(res.body).toEqual({ ...NOT_LINKED, enabled: false });
      const row = await prisma.users.findUniqueOrThrow({
        where: { id: ids['doctor'] },
      });
      expect(row.chat_whatsapp_enabled).toBe(false);
      await expect(activeLinks('doctor')).resolves.toEqual([]);
      await expect(pendingCodes('doctor')).resolves.toBe(0);
      // El código pedido antes de la baja ya no vincula nada.
      await expect(whatsapp(PHONE_LINKED, command)).resolves.toBe(
        WHATSAPP_REPLIES.linkFailed,
      );
      await expect(activeLinks('doctor')).resolves.toEqual([]);
    });

    it('desactivado: desde el número de su perfil recibe una respuesta fija y el modelo no se llama', async () => {
      const fake = llm.script([textResponse('no debería')]);

      const reply = await whatsapp(PHONE_PROFILE, '¿Qué pacientes tengo hoy?');

      expect(reply).toBe(WHATSAPP_REPLIES.disabled);
      expect(fake.requests).toHaveLength(0);
      await expect(
        actors.fromChannelSender('whatsapp', PHONE_PROFILE),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'disabled' });
      // Y no queda ninguna conversación suya por WhatsApp de ese intento.
      await expect(
        prisma.chat_sessions.count({
          where: { user_id: ids['doctor'], channel: 'whatsapp' },
        }),
      ).resolves.toBe(1);
    });

    it('desactivado: el número que tenía vinculado ya no lo identifica', async () => {
      await expect(
        actors.fromChannelSender('whatsapp', PHONE_LINKED),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'unknown' });
    });

    it('desactivado: no puede pedir otro código y su perfil se lo dice', async () => {
      const res = await call(
        'post',
        '/chat/channel-links/whatsapp',
        'doctor',
      ).expect(403);

      expect((res.body as { message: string }).message).toBe(DISABLED_MESSAGE);
      await expect(myStatus()).resolves.toEqual({
        ...NOT_LINKED,
        enabled: false,
      });
      await expect(pendingCodes('doctor')).resolves.toBe(0);
    });

    it('desactivado: en su panel lo sigue usando (es solo WhatsApp)', async () => {
      const fake = llm.script([textResponse('Aquí sigo.')]);

      const res = await call('post', '/chat/messages', 'doctor')
        .send({ message: 'Hola' })
        .expect(200);

      expect((res.body as { reply: string }).reply).toBe('Aquí sigo.');
      expect(fake.requests[0].tools.map((tool) => tool.name)).toContain(
        'get_my_agenda',
      );
    });

    it('a otro doctor no le cambia nada', async () => {
      await expect(myStatus('other')).resolves.toEqual({
        ...NOT_LINKED,
        enabled: true,
      });
    });

    it('al activarlo de nuevo no recupera el número: tiene que vincularlo otra vez', async () => {
      const res = await call('patch', assistantPath('doctor'), 'admin')
        .send({ enabled: true })
        .expect(200);

      expect(res.body).toEqual({ ...NOT_LINKED, enabled: true });
      await expect(
        actors.fromChannelSender('whatsapp', PHONE_LINKED),
      ).resolves.toMatchObject({ match: 'unknown' });
      // El número del perfil vuelve a reconocerlo, con el alcance de siempre.
      await expect(
        actors.fromChannelSender('whatsapp', PHONE_PROFILE),
      ).resolves.toMatchObject({
        actor: { userId: ids['doctor'] },
        match: 'staff',
      });

      await expect(linkNumber(PHONE_LINKED)).resolves.toBe(
        WHATSAPP_REPLIES.linkedDoctor,
      );
      const status = await myStatus();
      expect(status.link?.number).toBe('•••• 0102');
    });
  });

  describe('un vínculo sin uso vence a los 90 días', () => {
    function daysAgo(days: number): Date {
      return new Date(Date.now() - days * DAY_MS);
    }

    async function seedLink(
      number: string,
      verifiedAt: Date,
      lastUsedAt: Date | null,
    ): Promise<string> {
      // Una persona tiene un solo número vinculado: el anterior se revoca.
      await prisma.chat_channel_identities.updateMany({
        where: { user_id: ids['other'], revoked_at: null },
        data: { revoked_at: new Date() },
      });
      const row = await prisma.chat_channel_identities.create({
        data: {
          user_id: ids['other'],
          channel: 'whatsapp',
          external_id: number,
          verified_at: verifiedAt,
          last_used_at: lastUsedAt,
        },
      });
      return row.id;
    }

    function linkRow(id: string) {
      return prisma.chat_channel_identities.findUniqueOrThrow({
        where: { id },
      });
    }

    it('usado hace 89 días todavía vale, y el uso de hoy lo renueva', async () => {
      const id = await seedLink(PHONE_RECENT, daysAgo(200), daysAgo(89));

      await expect(
        actors.fromChannelSender('whatsapp', PHONE_RECENT),
      ).resolves.toMatchObject({
        actor: { userId: ids['other'] },
        match: 'linked',
      });
      const row = await linkRow(id);
      expect(row.revoked_at).toBeNull();
      expect(row.last_used_at?.getTime()).toBeGreaterThan(daysAgo(1).getTime());
    });

    it('usado hace 91 días ya no identifica a nadie y queda revocado', async () => {
      const id = await seedLink(PHONE_STALE, daysAgo(200), daysAgo(91));

      await expect(
        actors.fromChannelSender('whatsapp', PHONE_STALE),
      ).resolves.toEqual({ actor: { kind: 'anonymous' }, match: 'unknown' });
      expect((await linkRow(id)).revoked_at).not.toBeNull();
      await expect(myStatus('other')).resolves.toEqual({
        ...NOT_LINKED,
        enabled: true,
      });
    });

    it('vinculado hace 91 días y nunca usado: en el perfil ya no figura, aunque nadie haya escrito', async () => {
      await seedLink(PHONE_STALE, daysAgo(91), null);

      await expect(myStatus('other')).resolves.toEqual({
        ...NOT_LINKED,
        enabled: true,
      });
    });

    it('la pasada nocturna revoca los vencidos y deja los que se usan', async () => {
      const stale = await seedLink(PHONE_STALE, daysAgo(91), null);
      // El del doctor del recorrido anterior se vinculó recién: no se toca.
      const [fresh] = await activeLinks('doctor');

      await expect(linking.revokeIdle()).resolves.toBeGreaterThanOrEqual(1);

      expect((await linkRow(stale)).revoked_at).not.toBeNull();
      expect((await linkRow(fresh.id)).revoked_at).toBeNull();
    });
  });
});
