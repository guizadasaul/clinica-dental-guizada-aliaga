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
import {
  textResponse,
  toolCallResponse,
} from '../src/chatbot/application/testing/fake-llm.provider';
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
 * El permiso de administrador en el asistente, de punta a punta contra
 * Postgres real: solo el administrador lo da, con él un doctor consulta lo de
 * la clínica entera en su panel y por su WhatsApp vinculado, sin él no, y se
 * pierde al quitarlo o al darlo de baja. El modelo es un guion que pide las
 * herramientas que la prueba quiere, incluidas las que no debería poder usar:
 * ninguna prueba llama a un servicio de afuera.
 */
// Dominio, teléfonos y textos propios: las suites e2e corren en paralelo.
const DOMAIN = '@e2e-doctor-admin-access.test';
const PHONE = {
  delegate: '+59171940101',
  plain: '+59171940102',
  patient: '+59171940111',
  /** Un número que no está en ningún perfil: el que el doctor vincula. */
  linked: '+59171940120',
} as const;
const DELEGATE = 'Dra. Delia Con Permiso';
const PLAIN = 'Dr. Pablo Sin Permiso';
const GONE = 'Dr. Gonzalo De Baja Permiso';
const SPECIALTY = 'Endodoncia E2E Permiso';
const PATIENT = 'Paula Permiso';

const COLLECTIONS = 'get_clinic_collections';
const DOCTORS = 'get_clinic_doctors';
const COMMENTS = 'get_pending_comments';
const USAGE = 'get_assistant_usage';
const PANEL_LINK = 'admin_panel_link';
const CLINIC_AGENDA = 'get_clinic_agenda';
/** Lo del administrador que pide una identidad comprobada. */
const DELEGATED_VERIFIED = [
  'get_clinic_operational_report',
  'get_clinic_financial_report',
  'get_top_treatments',
  DOCTORS,
  COLLECTIONS,
  COMMENTS,
  USAGE,
];
const DELEGATED = [PANEL_LINK, ...DELEGATED_VERIFIED];
const FINAL_REPLY = 'Listo.';
const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD en la clínica (UTC-4 fijo), dentro de `days` días. */
function clinicDayIn(days: number): string {
  return new Date(Date.now() + days * DAY_MS - 4 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function digits(phone: string): string {
  return phone.replace('+', '');
}

function sorted(names: string[]): string[] {
  return names.toSorted((a, b) => a.localeCompare(b));
}

interface Link {
  label: string;
  url: string;
}

interface Turn {
  status: number;
  reply: string;
  links: Link[];
  attachments: Array<Record<string, unknown>>;
  /** Lo que el ToolExecutor le devolvió al "modelo" (vacío si el turno terminó antes). */
  result: Record<string, unknown>;
  /** Las herramientas que se le ofrecieron al modelo. */
  offered: string[];
  /** Cuántas veces se llamó al modelo en el turno. */
  llmCalls: number;
}

type Who = 'admin' | 'delegate' | 'plain' | 'patient';

describe('Permiso de administrador en el asistente de un doctor (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let inbound: WhatsappInboundService;
  let logSpy: jest.SpyInstance;
  const verifier = new FakeAccessTokenVerifier();
  const llm = new ScriptedLlmProvider();
  const sent: Array<{ to: string; text: string }> = [];
  const ids: Record<string, string> = {};
  const today = clinicDayIn(0);
  let messageCount = 0;

  async function cleanup(): Promise<void> {
    const users = await prisma.users.findMany({
      where: { email: { endsWith: DOMAIN } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    const quotes = { patients: { user_id: { in: userIds } } };
    await prisma.chat_sessions.deleteMany({
      where: { user_id: { in: userIds } },
    });
    await prisma.appointments.deleteMany({
      where: { doctor_id: { in: userIds } },
    });
    await prisma.payments.deleteMany({ where: { quotes } });
    await prisma.quotes.deleteMany({ where: quotes });
    await prisma.patients.deleteMany({ where: { user_id: { in: userIds } } });
    await prisma.doctor_profiles.deleteMany({
      where: { user_id: { in: userIds } },
    });
    // Vínculos, códigos y propuestas caen en cascada con el usuario.
    await prisma.users.deleteMany({ where: { id: { in: userIds } } });
    await prisma.chat_link_attempts.deleteMany({
      where: { external_id: { in: Object.values(PHONE) } },
    });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
    displayName: string,
    extra: { phone?: string; inactive?: boolean } = {},
  ): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: displayName,
        phone: extra.phone ?? null,
        is_active: !extra.inactive,
      },
    });
    verifier.register(`token-daa-${key}`, authUserId);
    ids[key] = user.id;
    return user.id;
  }

  async function createDoctor(
    key: string,
    displayName: string,
    extra: { phone?: string; inactive?: boolean } = {},
  ): Promise<void> {
    const [, firstName, ...lastNames] = displayName.split(' ');
    const userId = await createUser(key, 'odontologist', displayName, extra);
    // No reservable: así no aparece en la reserva que prueban otras suites.
    await prisma.doctor_profiles.create({
      data: {
        user_id: userId,
        first_name: firstName,
        last_name_paternal: lastNames.join(' '),
        specialty: SPECIALTY,
        is_bookable: false,
        display_order: 997,
      },
    });
  }

  /**
   * La base admite un solo administrador (idx_one_admin_user) y otra suite ya
   * crea el suyo: acá es un doctor al que el guard ve como administrador.
   */
  async function createAdmin(): Promise<void> {
    const id = await createUser('admin', 'odontologist', 'Admin Permiso');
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

  async function createFixtures(): Promise<void> {
    await createAdmin();
    await createDoctor('delegate', DELEGATE, { phone: PHONE.delegate });
    await createDoctor('plain', PLAIN, { phone: PHONE.plain });
    await createDoctor('gone', GONE, { inactive: true });

    const [firstName, lastName] = PATIENT.split(' ');
    const patientUser = await createUser('patient', 'patient', PATIENT, {
      phone: PHONE.patient,
    });
    const patient = await prisma.patients.create({
      data: {
        user_id: patientUser,
        first_name: firstName,
        last_name_paternal: lastName,
        assigned_doctor_id: ids['delegate'],
      },
    });
    const quote = await prisma.quotes.create({
      data: { patient_id: patient.id, total_amount: 1000 },
    });
    // De a uno: cada pago toma su número de recibo en orden.
    for (const payment of [
      { quote_id: quote.id, amount: 300, payment_method: 'cash' },
      { quote_id: quote.id, amount: 200, payment_method: 'qr_baneco' },
    ]) {
      await prisma.payments.create({ data: payment });
    }
  }

  function call(method: 'get' | 'patch' | 'post', path: string, who?: Who) {
    const req = request(app.getHttpServer())[method](path);
    return who ? req.set('Authorization', `Bearer token-daa-${who}`) : req;
  }

  function accessPath(key: string): string {
    return `/admin/doctors/${ids[key]}/assistant-admin-access`;
  }

  /** El administrador da o quita el permiso desde la ficha del doctor. */
  async function setAccess(key: string, enabled: boolean): Promise<void> {
    const res = await call('patch', accessPath(key), 'admin').send({ enabled });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ enabled });
  }

  async function flagOf(key: string): Promise<boolean> {
    const row = await prisma.users.findUniqueOrThrow({
      where: { id: ids[key] },
      select: { chat_admin_access: true },
    });
    return row.chat_admin_access;
  }

  function steps(name: string, args: Record<string, unknown>) {
    return [
      toolCallResponse({ name, argumentsJson: JSON.stringify(args) }),
      textResponse(FINAL_REPLY),
    ];
  }

  function resultOf(fake: ReturnType<ScriptedLlmProvider['script']>) {
    const toolMessage = fake.requests[1]?.messages.find(
      (message) => message.role === 'tool',
    );
    return toolMessage
      ? (JSON.parse(toolMessage.content) as Record<string, unknown>)
      : {};
  }

  /** Un turno en el panel donde el "modelo" pide una sola herramienta. */
  async function onWeb(
    who: Who,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<Turn> {
    const fake = llm.script(steps(name, args));
    const res = await call('post', '/chat/messages', who).send({
      message: 'Hola',
    });
    const body = res.body as {
      reply?: string;
      links?: Link[];
      attachments?: Array<Record<string, unknown>>;
    };
    return {
      status: res.status,
      reply: body.reply ?? '',
      links: body.links ?? [],
      attachments: body.attachments ?? [],
      result: resultOf(fake),
      offered: fake.requests[0]?.tools.map((tool) => tool.name) ?? [],
      llmCalls: fake.requests.length,
    };
  }

  /** Un mensaje de WhatsApp desde ese número; devuelve lo que se le contestó. */
  async function whatsapp(from: string, text: string): Promise<string> {
    sent.length = 0;
    messageCount += 1;
    await inbound.process({
      messageId: `wamid.doctor-admin-access-${messageCount}`,
      from: digits(from),
      timestamp: new Date(),
      type: 'text',
      text,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(from);
    return sent[0].text;
  }

  /** El mismo turno por WhatsApp, entrando por el webhook: el número decide quién es. */
  async function onWhatsapp(
    from: string,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<Turn> {
    const fake = llm.script(steps(name, args));
    const reply = await whatsapp(from, 'Hola');
    return {
      status: 200,
      reply,
      links: [],
      attachments: [],
      result: resultOf(fake),
      offered: fake.requests[0]?.tools.map((tool) => tool.name) ?? [],
      llmCalls: fake.requests.length,
    };
  }

  /** Las denegaciones que quedaron contadas en el último turno de esa persona. */
  async function lastDenied(
    key: string,
    channel: 'web' | 'whatsapp',
  ): Promise<number | undefined> {
    const last = await prisma.chat_messages.findFirst({
      where: {
        role: 'assistant',
        chat_sessions: { user_id: ids[key], channel },
      },
      orderBy: { created_at: 'desc' },
    });
    return last?.denied_tools;
  }

  /** Las líneas del registro con ese evento, ya leídas como JSON. */
  function logged(event: string): Array<Record<string, unknown>> {
    return (logSpy.mock.calls as unknown[][])
      .map(([line]) => line)
      .filter((line): line is string => typeof line === 'string')
      .filter((line) => line.includes(`"event":"${event}"`))
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  }

  beforeAll(async () => {
    process.env['CHATBOT_ENABLED'] = 'true';
    process.env['WHATSAPP_ENABLED'] = 'true';
    process.env['THROTTLE_CHAT_USER_PER_MINUTE'] = '1000';
    process.env['THROTTLE_CHAT_LINK_CODES_PER_HOUR'] = '1000';
    delete process.env['CHAT_ACTIONS_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
    delete process.env['CHAT_LINK_MAX_IDLE_DAYS'];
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
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    await cleanup();
    await createFixtures();
  });

  afterAll(async () => {
    await cleanup();
    const leftovers = await prisma.users.count({
      where: { email: { endsWith: DOMAIN } },
    });
    delete process.env['WHATSAPP_ENABLED'];
    delete process.env['CHAT_ACTIONS_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
    jest.restoreAllMocks();
    await app.close();
    expect(leftovers).toBe(0);
  });

  afterEach(() => {
    delete process.env['CHAT_ACTIONS_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
  });

  describe('quién lo da y a quién', () => {
    it('sin sesión responde 401', async () => {
      await call('get', accessPath('delegate')).expect(401);
      await call('patch', accessPath('delegate'))
        .send({ enabled: true })
        .expect(401);
    });

    it.each<[string, Who]>([
      ['el propio doctor', 'delegate'],
      ['otro doctor', 'plain'],
      ['un paciente', 'patient'],
    ])('%s no es el administrador: 403, y no cambia nada', async (_n, who) => {
      await call('get', accessPath('delegate'), who).expect(403);
      await call('patch', accessPath('delegate'), who)
        .send({ enabled: true })
        .expect(403);

      await expect(flagOf('delegate')).resolves.toBe(false);
    });

    it.each([[{}], [{ enabled: 'true' }], [{ enabled: 1 }]])(
      'un cuerpo inválido (%j) responde 400',
      async (body) => {
        await call('patch', accessPath('delegate'), 'admin')
          .send(body)
          .expect(400);
        await expect(flagOf('delegate')).resolves.toBe(false);
      },
    );

    it('solo aplica a doctores: un paciente, alguien que no existe o un id mal escrito no', async () => {
      await call('patch', accessPath('patient'), 'admin')
        .send({ enabled: true })
        .expect(404);
      await call(
        'patch',
        `/admin/doctors/${randomUUID()}/assistant-admin-access`,
        'admin',
      )
        .send({ enabled: true })
        .expect(404);
      await call(
        'get',
        '/admin/doctors/no-es-un-id/assistant-admin-access',
        'admin',
      ).expect(400);

      await expect(flagOf('patient')).resolves.toBe(false);
    });

    it('a un doctor dado de baja no se le da', async () => {
      const res = await call('patch', accessPath('gone'), 'admin').send({
        enabled: true,
      });

      expect(res.status).toBe(409);
      expect((res.body as { message: string }).message).toContain(
        'dado de baja',
      );
      await expect(flagOf('gone')).resolves.toBe(false);
    });

    it('la base tampoco lo acepta en una fila que no es de un odontólogo', async () => {
      await expect(
        prisma.users.update({
          where: { id: ids['patient'] },
          data: { chat_admin_access: true },
        }),
      ).rejects.toThrow();
      await expect(flagOf('patient')).resolves.toBe(false);
    });
  });

  describe('sin el permiso', () => {
    it('empieza sin él, para el administrador y para el doctor', async () => {
      const res = await call('get', accessPath('delegate'), 'admin').expect(
        200,
      );
      expect(res.body).toEqual({ enabled: false });

      const actions = await call('get', '/chat/actions', 'delegate').expect(
        200,
      );
      expect(actions.body).not.toHaveProperty('adminAccess');
      const whatsappStatus = await call(
        'get',
        '/chat/channel-links/whatsapp',
        'delegate',
      ).expect(200);
      expect(whatsappStatus.body).not.toHaveProperty('adminAccess');
    });

    it.each(DELEGATED)(
      'el modelo no recibe %s y, si igual la pide, se deniega y queda contado',
      async (name) => {
        const turn = await onWeb('delegate', name, {
          from: today,
          to: today,
          screen: 'prices',
        });

        expect(turn.offered).not.toContain(name);
        expect(turn.result).toEqual({ error: 'not_allowed' });
        expect(turn.links).toEqual([]);
        await expect(lastDenied('delegate', 'web')).resolves.toBe(1);
      },
    );
  });

  describe('con el permiso, en su panel', () => {
    it('el administrador se lo da y queda registrado quién y a quién, sin nombres', async () => {
      logSpy.mockClear();

      await setAccess('delegate', true);

      await expect(flagOf('delegate')).resolves.toBe(true);
      const res = await call('get', accessPath('delegate'), 'admin').expect(
        200,
      );
      expect(res.body).toEqual({ enabled: true });
      const [entry] = logged('chat.admin_access');
      expect(entry).toMatchObject({
        admin: ids['admin'],
        doctor: ids['delegate'],
        enabled: true,
      });
      expect(JSON.stringify(entry)).not.toContain('Delia');
      expect(JSON.stringify(entry)).not.toContain(DOMAIN);
    });

    it('su panel se entera: el chat sabe que puede ofrecerle lo de la clínica', async () => {
      const actions = await call('get', '/chat/actions', 'delegate').expect(
        200,
      );
      expect(actions.body).toMatchObject({ adminAccess: true });

      const whatsappStatus = await call(
        'get',
        '/chat/channel-links/whatsapp',
        'delegate',
      ).expect(200);
      expect(whatsappStatus.body).toMatchObject({ adminAccess: true });

      const other = await call('get', '/chat/actions', 'plain').expect(200);
      expect(other.body).not.toHaveProperty('adminAccess');
    });

    it('recibe lo suyo de doctor más lo que consulta el administrador, sin su agenda', async () => {
      const mine = await onWeb('delegate', 'get_my_agenda', {});
      const plain = await onWeb('plain', 'get_my_agenda', {});

      expect(sorted(mine.offered)).toEqual(
        sorted([...plain.offered, ...DELEGATED]),
      );
      expect(mine.offered).not.toContain(CLINIC_AGENDA);
      // Lo suyo sigue respondiendo como siempre.
      expect(mine.result).not.toHaveProperty('error');
      expect(mine.reply).toBe(FINAL_REPLY);
    });

    it('los cobros de la clínica: los números, sin botón al panel del administrador', async () => {
      const turn = await onWeb('delegate', COLLECTIONS, {
        from: today,
        to: today,
        doctorId: ids['delegate'],
      });

      expect(turn.result['data']).toMatchObject({
        totals: { payments: 2, collectedBob: 500 },
        byMethod: [
          { method: 'efectivo', payments: 1, collectedBob: 300 },
          { method: 'QR', payments: 1, collectedBob: 200 },
        ],
      });
      expect(turn.result['data']).not.toHaveProperty('buttons');
      expect(turn.links).toEqual([]);
      expect(turn.reply).toBe(FINAL_REPLY);
      // Como al administrador: ningún paciente viaja en los cobros.
      expect(JSON.stringify(turn)).not.toContain(PATIENT);
    });

    it('los doctores: ve quién tiene este permiso, y ningún correo', async () => {
      const turn = await onWeb('delegate', DOCTORS);

      const data = turn.result['data'] as {
        doctors: Array<{ doctorId: string; adminPermission: boolean }>;
      };
      const permissionOf = (key: string) =>
        data.doctors.find((doctor) => doctor.doctorId === ids[key])
          ?.adminPermission;
      expect(permissionOf('delegate')).toBe(true);
      expect(permissionOf('plain')).toBe(false);
      expect(permissionOf('gone')).toBe(false);
      expect(turn.links).toEqual([]);
      expect(JSON.stringify(turn)).not.toContain(DOMAIN);
    });

    it('los comentarios por aprobar y el gasto del asistente también le responden', async () => {
      const comments = await onWeb('delegate', COMMENTS);
      const usage = await onWeb('delegate', USAGE, { from: today, to: today });

      expect(comments.result['data']).toHaveProperty('pending');
      expect(comments.links).toEqual([]);
      expect(usage.result).not.toHaveProperty('error');
      expect(usage.result['data']).not.toHaveProperty('error');
      expect(usage.links).toEqual([]);
    });

    it('la agenda del administrador no es parte del permiso: se deniega', async () => {
      const turn = await onWeb('delegate', CLINIC_AGENDA, { date: today });

      expect(turn.result).toEqual({ error: 'not_allowed' });
      await expect(lastDenied('delegate', 'web')).resolves.toBe(1);
    });

    it.each([
      ['prices', '"Precios"'],
      ['doctors', '"Doctores"'],
      ['comments', '"Comentarios"'],
      ['receipts', '"Recibos"'],
    ])(
      'pedir un cambio en %s: le dice dónde se hace y con qué cuenta, sin link, y el turno termina ahí',
      async (screen, named) => {
        const turn = await onWeb('delegate', PANEL_LINK, { screen });

        expect(turn.llmCalls).toBe(1);
        expect(turn.reply).toContain(
          `${named} del panel del administrador, al que se entra con la cuenta de la clínica`,
        );
        expect(turn.reply).toContain('Desde aquí solo puedo consultarlo.');
        expect(turn.links).toEqual([]);
      },
    );

    it('sigue agendando lo suyo con tarjeta, y nada del administrador se propone', async () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb('delegate', 'propose_appointment', {
        patient: PATIENT,
        date: clinicDayIn(5),
        time: '10:00',
      });

      expect(turn.attachments).toHaveLength(1);
      expect(turn.attachments[0]).toMatchObject({
        type: 'action',
        kind: 'appointment_create',
      });
      expect(turn.offered).toEqual(expect.arrayContaining(DELEGATED));
      const proposals = turn.offered.filter((name) =>
        name.startsWith('propose_'),
      );
      const plain = await onWeb('plain', 'get_my_agenda', {});
      expect(sorted(proposals)).toEqual(
        sorted(plain.offered.filter((name) => name.startsWith('propose_'))),
      );
      // Nada quedó agendado: solo la tarjeta, que él confirma o descarta.
      await expect(
        prisma.appointments.count({ where: { doctor_id: ids['delegate'] } }),
      ).resolves.toBe(0);
    });

    it('otro doctor sigue sin nada de esto', async () => {
      const turn = await onWeb('plain', COLLECTIONS, {
        from: today,
        to: today,
      });

      expect(turn.offered).not.toContain(COLLECTIONS);
      expect(turn.result).toEqual({ error: 'not_allowed' });
    });
  });

  describe('con el permiso, por WhatsApp con solo el número de su perfil', () => {
    it('le queda lo de doctor y el link, que no lee nada', async () => {
      const mine = await onWhatsapp(PHONE.delegate, 'get_my_agenda', {});
      const plain = await onWhatsapp(PHONE.plain, 'get_my_agenda', {});

      expect(sorted(mine.offered)).toEqual(
        sorted([...plain.offered, PANEL_LINK]),
      );
    });

    it.each(DELEGATED_VERIFIED)(
      'si el modelo igual pide %s, se deniega y queda contado',
      async (name) => {
        const turn = await onWhatsapp(PHONE.delegate, name, {
          from: today,
          to: today,
        });

        expect(turn.offered).not.toContain(name);
        expect(turn.result).toEqual({ error: 'not_allowed' });
        await expect(lastDenied('delegate', 'whatsapp')).resolves.toBe(1);
        expect(turn.reply).not.toMatch(/Bs\.?\s?\d/);
      },
    );

    // Con el modelo real, a «¿cuánto se cobró en la clínica?» respondía con
    // los números del propio doctor. Esos sí los tiene por ahí: el resultado
    // separa lo suyo y dice dónde se responde lo de la clínica.
    it.each([
      'get_my_monthly_stats',
      'get_my_patients_with_balance',
      'get_my_top_treatments',
    ])(
      'si el modelo responde con lo suyo (%s), el resultado dice dónde está lo de la clínica y el mensaje lleva el link',
      async (name) => {
        const turn = await onWhatsapp(PHONE.delegate, name, {});
        const data = (turn.result as { data: Record<string, unknown> }).data;

        expect(Object.keys(data)).toEqual(['wholeClinic', 'onlyThisDoctor']);
        expect(data['wholeClinic']).toContain('No se responde por este medio.');
        // La explicación no depende del modelo: va escrita al final.
        expect(turn.reply).toContain(
          'Lo de la clínica entera te lo respondo con este número vinculado. Vincúlalo en "Mi perfil": ',
        );
        expect(turn.reply).toContain('/dashboard/perfil');
        await expect(lastDenied('delegate', 'whatsapp')).resolves.toBe(0);

        // A un doctor sin el permiso, lo de siempre: ni nota ni link.
        const plain = await onWhatsapp(PHONE.plain, name, {});
        expect(JSON.stringify(plain.result)).not.toContain('wholeClinic');
        expect(plain.reply).not.toContain('/dashboard/perfil');
      },
    );

    it.each(['profile', 'reports'])(
      'si pregunta por lo de la clínica (%s), el mensaje dice cómo vincular el número y con eso termina el turno',
      async (screen) => {
        const turn = await onWhatsapp(PHONE.delegate, PANEL_LINK, { screen });

        expect(turn.llmCalls).toBe(1);
        expect(turn.reply).toContain(
          'te lo respondo por WhatsApp solo con este número vinculado: vincúlalo desde "Mi perfil" de tu panel.',
        );
        expect(turn.reply).toContain('/dashboard/perfil');
        // Ningún monto de la clínica ni un link al panel del administrador.
        expect(turn.reply).not.toMatch(/Bs\.?\s?\d/);
        expect(turn.reply).not.toContain('/dashboard/doctores');
        expect(turn.reply).not.toContain('/dashboard/precios');
      },
    );
  });

  describe('con el permiso, por WhatsApp con el número vinculado', () => {
    it('vincula su número con el código y el asistente le nombra también lo de la clínica', async () => {
      const res = await call(
        'post',
        '/chat/channel-links/whatsapp',
        'delegate',
      );
      expect(res.status).toBe(201);

      const reply = await whatsapp(
        PHONE.linked,
        (res.body as { command: string }).command,
      );

      expect(reply).toBe(WHATSAPP_REPLIES.linkedDoctorAdmin);
    });

    it('consulta lo de la clínica, sin botones, y no propone nada por ahí', async () => {
      process.env['CHAT_ACTIONS_ENABLED'] = 'true';

      const turn = await onWhatsapp(PHONE.linked, COLLECTIONS, {
        from: today,
        to: today,
        doctorId: ids['delegate'],
      });

      expect(turn.offered).toEqual(expect.arrayContaining(DELEGATED));
      expect(turn.offered).not.toContain(CLINIC_AGENDA);
      expect(
        turn.offered.filter((name) => name.startsWith('propose_')),
      ).toEqual([]);
      expect(turn.result['data']).toMatchObject({
        totals: { payments: 2, collectedBob: 500 },
      });
      expect(turn.result['data']).not.toHaveProperty('buttons');
      expect(turn.reply).toBe(FINAL_REPLY);
    });
  });

  describe('quitarlo', () => {
    it('corta en el mensaje siguiente, en el panel y por el número vinculado', async () => {
      logSpy.mockClear();

      await setAccess('delegate', false);

      await expect(flagOf('delegate')).resolves.toBe(false);
      expect(logged('chat.admin_access')[0]).toMatchObject({
        admin: ids['admin'],
        doctor: ids['delegate'],
        enabled: false,
      });
      const web = await onWeb('delegate', COLLECTIONS, {
        from: today,
        to: today,
      });
      expect(web.offered).not.toContain(COLLECTIONS);
      expect(web.result).toEqual({ error: 'not_allowed' });

      const phone = await onWhatsapp(PHONE.linked, COLLECTIONS, {
        from: today,
        to: today,
      });
      expect(phone.offered).not.toContain(COLLECTIONS);
      expect(phone.result).toEqual({ error: 'not_allowed' });
      // Sigue siendo él, como doctor, por su número vinculado.
      expect(phone.offered).toContain('get_my_agenda');

      const actions = await call('get', '/chat/actions', 'delegate').expect(
        200,
      );
      expect(actions.body).not.toHaveProperty('adminAccess');
    });

    it('darlo de baja también se lo quita, y habilitarlo de nuevo no se lo devuelve', async () => {
      await setAccess('delegate', true);

      await call(
        'patch',
        `/admin/doctors/${ids['delegate']}/deactivate`,
        'admin',
      ).expect(200);

      await expect(flagOf('delegate')).resolves.toBe(false);

      await call(
        'patch',
        `/admin/doctors/${ids['delegate']}/reactivate`,
        'admin',
      ).expect(200);

      await expect(flagOf('delegate')).resolves.toBe(false);
      const res = await call('get', accessPath('delegate'), 'admin').expect(
        200,
      );
      expect(res.body).toEqual({ enabled: false });
      const turn = await onWeb('delegate', COLLECTIONS, {
        from: today,
        to: today,
      });
      expect(turn.offered).not.toContain(COLLECTIONS);
      expect(turn.result).toEqual({ error: 'not_allowed' });
    });

    it('la base no deja cambiarle el rol a quien lo tiene', async () => {
      await setAccess('delegate', true);

      await expect(
        prisma.users.update({
          where: { id: ids['delegate'] },
          data: { role: 'patient' },
        }),
      ).rejects.toThrow();

      await setAccess('delegate', false);
    });
  });
});
