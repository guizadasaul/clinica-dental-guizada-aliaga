import { createHmac, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { UserRole } from '../src/auth/domain/value-objects/UserRole';
import {
  ChatService,
  hashAnonToken,
} from '../src/chatbot/application/chat.service';
import {
  textResponse,
  toolCallResponse,
} from '../src/chatbot/application/testing/fake-llm.provider';
import {
  WHATSAPP_REPLIES,
  WhatsappInboundService,
} from '../src/chatbot/application/whatsapp-inbound.service';
import type { ChatActor } from '../src/chatbot/domain/ChatActor';
import { LlmProvider } from '../src/chatbot/domain/LlmProvider';
import { WhatsappSender } from '../src/chatbot/domain/WhatsappSender';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';
import { ScriptedLlmProvider } from './support/scripted-llm.provider';

/**
 * El asistente del paciente, de punta a punta contra Postgres real: el botón
 * al WhatsApp de su doctor, su historia clínica y el vínculo de su número.
 * El modelo es un guion que pide las herramientas que la prueba quiere,
 * incluidas las que no debería poder usar: ninguna prueba llama a un servicio
 * de afuera.
 */
// Dominio, teléfonos y catálogos propios: las suites e2e corren en paralelo.
const DOMAIN = '@e2e-patient-assistant.test';
const PHONE = {
  doctor1: '+59171920101',
  doctor2: '+59171920102',
  patientA: '+59171920111',
  patientB: '+59171920112',
  /** Un número que no está en ninguna ficha: el que la paciente A vincula. */
  linked: '+59171920120',
} as const;
const DOCTOR_1 = 'Dra. Uno Asistente Paciente';
const DOCTOR_2 = 'Dr. Dos Asistente Paciente';
const A = {
  name: 'Ana Asistente',
  otherDiseases: 'Gastritis A E2E',
  medication: 'Losartán A E2E',
  conditionNote: 'Nota privada del doctor A E2E',
  findingDescription: 'Cara oclusal A E2E',
};
const B = {
  name: 'Beto Ajeno',
  otherDiseases: 'Hepatitis B E2E',
  medication: 'Warfarina B E2E',
};
const CONDITION = { code: 'e2e_pa_condition', name: 'Condición Paciente E2E' };
const DIAGNOSIS = { code: 'e2e_pa_caries', name: 'Caries Paciente E2E' };
const DIAGNOSIS_CATEGORY = 'e2e_pa_category';
const CONTACT = 'contact_my_doctor';
const CLINICAL_RECORD = 'get_my_clinical_record';
const PANEL_LINK = 'get_my_panel_link';
const NEW_PATIENT_TOOLS = [CONTACT, CLINICAL_RECORD, PANEL_LINK];
const FINAL_REPLY = 'Listo.';
const DAY_MS = 24 * 60 * 60 * 1000;
/** Lo de B que A nunca debe recibir, ni al revés el número del doctor ajeno. */
const B_MARKERS = [B.name, B.otherDiseases, B.medication];

/** YYYY-MM-DD en la clínica (UTC-4 fijo), dentro de `days` días. */
function clinicDayIn(days: number): string {
  return new Date(Date.now() + days * DAY_MS - 4 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

function digits(phone: string): string {
  return phone.replace('+', '');
}

/** El mensaje que el botón deja escrito en el chat del doctor. */
function prefilled(url: string): string {
  return new URL(url).searchParams.get('text') ?? '';
}

/**
 * Las conversaciones anónimas de un número de WhatsApp no cuelgan de ningún
 * usuario: se ubican por el mismo token que deriva el servidor.
 */
function whatsappAnonHash(number: string): string {
  const secret = process.env['WHATSAPP_APP_SECRET'] ?? 'whatsapp';
  return hashAnonToken(
    createHmac('sha256', secret)
      .update(`whatsapp:${number}`)
      .digest('base64url'),
  );
}

interface Link {
  label: string;
  url: string;
}

interface Turn {
  status: number;
  reply: string;
  links: Link[];
  attachments: unknown[];
  sessionId: string;
  /** Lo que el ToolExecutor le devolvió al "modelo" (vacío si el turno terminó antes). */
  result: Record<string, unknown>;
  /** Las herramientas que se le ofrecieron al modelo. */
  offered: string[];
  /** Cuántas veces se llamó al modelo en el turno. */
  llmCalls: number;
}

describe('Asistente del paciente: botón a su doctor, historia clínica y vínculo de WhatsApp (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let chat: ChatService;
  let inbound: WhatsappInboundService;
  const verifier = new FakeAccessTokenVerifier();
  const llm = new ScriptedLlmProvider();
  const sent: Array<{ to: string; text: string }> = [];
  const anonTokens: string[] = [];
  const ids: Record<string, string> = {};
  const patientIds: Record<string, string> = {};
  const day1 = clinicDayIn(2);
  const day2 = clinicDayIn(4);
  let messageCount = 0;

  async function cleanup(): Promise<void> {
    const users = await prisma.users.findMany({
      where: { email: { endsWith: DOMAIN } },
      select: { id: true },
    });
    const userIds = users.map((user) => user.id);
    const ofPatients = { patients: { user_id: { in: userIds } } };
    await prisma.chat_sessions.deleteMany({
      where: {
        OR: [
          { user_id: { in: userIds } },
          {
            anon_token_hash: {
              in: [PHONE.linked, digits(PHONE.linked)].map(whatsappAnonHash),
            },
          },
        ],
      },
    });
    await prisma.appointments.deleteMany({
      where: { OR: [{ doctor_id: { in: userIds } }, ofPatients] },
    });
    // Sus antecedentes, su medicación y su diagnóstico caen con la ficha.
    await prisma.patients.deleteMany({ where: { user_id: { in: userIds } } });
    await prisma.doctor_profiles.deleteMany({
      where: { user_id: { in: userIds } },
    });
    // Vínculos y códigos caen en cascada con el usuario.
    await prisma.users.deleteMany({ where: { id: { in: userIds } } });
    await prisma.chat_link_attempts.deleteMany({
      where: { external_id: { in: Object.values(PHONE) } },
    });
    await prisma.diagnoses.deleteMany({ where: { code: DIAGNOSIS.code } });
    await prisma.diagnosis_categories.deleteMany({
      where: { code: DIAGNOSIS_CATEGORY },
    });
    await prisma.medical_conditions.deleteMany({
      where: { code: CONDITION.code },
    });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
    displayName: string,
    phone: string,
  ): Promise<string> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: displayName,
        phone,
      },
    });
    verifier.register(`token-pa-${key}`, authUserId);
    ids[key] = user.id;
    return user.id;
  }

  async function createPatient(
    key: 'patientA' | 'patientB',
    file: { name: string; otherDiseases: string; medication: string },
    doctorKey: string,
  ): Promise<string> {
    const [firstName, lastName] = file.name.split(' ');
    const userId = await createUser(key, 'patient', file.name, PHONE[key]);
    const patient = await prisma.patients.create({
      data: {
        user_id: userId,
        first_name: firstName,
        last_name_paternal: lastName,
        assigned_doctor_id: ids[doctorKey],
      },
    });
    await prisma.medical_history.create({
      data: { patient_id: patient.id, other_diseases: file.otherDiseases },
    });
    await prisma.patient_medications.create({
      data: { patient_id: patient.id, drug_name: file.medication },
    });
    patientIds[key] = patient.id;
    return patient.id;
  }

  async function createFixtures(): Promise<void> {
    await createUser('doctor1', 'odontologist', DOCTOR_1, PHONE.doctor1);
    await createUser('doctor2', 'odontologist', DOCTOR_2, PHONE.doctor2);
    // Reservable: así sale en la lista de doctores que ve cualquiera.
    await prisma.doctor_profiles.create({
      data: { user_id: ids['doctor1'], is_bookable: true, display_order: 999 },
    });
    const patientA = await createPatient('patientA', A, 'doctor1');
    const patientB = await createPatient('patientB', B, 'doctor2');

    // A se atiende con los dos doctores; B, solo con el segundo.
    await prisma.appointments.createMany({
      data: [
        {
          patient_id: patientA,
          doctor_id: ids['doctor1'],
          appointment_datetime: new Date(`${day1}T10:00:00-04:00`),
          status: 'confirmed',
          source: 'public_web',
        },
        {
          patient_id: patientA,
          doctor_id: ids['doctor2'],
          appointment_datetime: new Date(`${day2}T11:00:00-04:00`),
          status: 'confirmed',
          source: 'public_web',
        },
        {
          patient_id: patientB,
          doctor_id: ids['doctor2'],
          appointment_datetime: new Date(`${day1}T09:00:00-04:00`),
          status: 'confirmed',
          source: 'public_web',
        },
      ],
    });

    const condition = await prisma.medical_conditions.create({
      data: { ...CONDITION, display_order: 999 },
    });
    await prisma.patient_medical_conditions.create({
      data: {
        patient_id: patientA,
        medical_condition_id: condition.id,
        notes: A.conditionNote,
      },
    });
    const category = await prisma.diagnosis_categories.create({
      data: {
        code: DIAGNOSIS_CATEGORY,
        name: 'Categoría E2E del asistente del paciente',
        display_order: 999,
      },
    });
    const caries = await prisma.diagnoses.create({
      data: {
        category_id: category.id,
        code: DIAGNOSIS.code,
        name: DIAGNOSIS.name,
        scope: 'single_tooth',
        color: '#dc2626',
        display_order: 1,
      },
    });
    await prisma.dental_exams.create({
      data: {
        patient_id: patientA,
        version: 1,
        kind: 'diagnosis',
        recorded_by: ids['doctor1'],
        dental_exam_findings: {
          create: {
            diagnosis_id: caries.id,
            tooth_number: 16,
            tooth_type: 'permanent',
            description: A.findingDescription,
          },
        },
      },
    });
  }

  type Who = 'patientA' | 'patientB' | 'doctor1';

  function http(method: 'get' | 'post' | 'delete', path: string, who: Who) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer token-pa-${who}`);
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

  /** Un turno en la web donde el "modelo" pide una sola herramienta. */
  async function onWeb(
    who: Who | null,
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<Turn> {
    const fake = llm.script(steps(name, args));
    const res = who
      ? await http('post', '/chat/messages', who).send({ message: 'Hola' })
      : await request(app.getHttpServer())
          .post('/public/chat/messages')
          .send({ message: 'Hola' });
    const body = res.body as {
      sessionId?: string;
      sessionToken?: string;
      reply?: string;
      links?: Link[];
      attachments?: unknown[];
    };
    if (body.sessionToken) anonTokens.push(body.sessionToken);
    return {
      status: res.status,
      reply: body.reply ?? '',
      links: body.links ?? [],
      attachments: body.attachments ?? [],
      sessionId: body.sessionId ?? '',
      result: resultOf(fake),
      offered: fake.requests[0]?.tools.map((tool) => tool.name) ?? [],
      llmCalls: fake.requests.length,
    };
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
      sessionId: '',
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
      messageId: `wamid.patient-assistant-${messageCount}`,
      from: digits(from),
      timestamp: new Date(),
      type: 'text',
      text,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(from);
    return sent[0].text;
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

  function saved() {
    return Promise.all([
      prisma.appointments.findMany({
        where: { patient_id: { in: Object.values(patientIds) } },
        orderBy: { appointment_datetime: 'asc' },
        select: { id: true, status: true, appointment_datetime: true },
      }),
      prisma.chat_actions.count({
        where: { user_id: { in: Object.values(ids) } },
      }),
      prisma.medical_history.findMany({
        where: { patient_id: { in: Object.values(patientIds) } },
        orderBy: { patient_id: 'asc' },
        select: { other_diseases: true, updated_at: true },
      }),
    ]);
  }

  beforeAll(async () => {
    process.env['CHATBOT_ENABLED'] = 'true';
    process.env['WHATSAPP_ENABLED'] = 'true';
    process.env['CHAT_ACTIONS_ENABLED'] = 'true';
    process.env['THROTTLE_CHAT_USER_PER_MINUTE'] = '1000';
    process.env['THROTTLE_CHAT_PUBLIC_PER_HOUR'] = '1000';
    process.env['THROTTLE_CHAT_LINK_CODES_PER_HOUR'] = '1000';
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
    chat = app.get(ChatService);
    inbound = app.get(WhatsappInboundService);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    await cleanup();
    await createFixtures();
  });

  afterAll(async () => {
    await prisma.chat_sessions.deleteMany({
      where: { anon_token_hash: { in: anonTokens.map(hashAnonToken) } },
    });
    await cleanup();
    const leftovers = await prisma.users.count({
      where: { email: { endsWith: DOMAIN } },
    });
    delete process.env['WHATSAPP_ENABLED'];
    delete process.env['CHAT_CLINICAL_ENABLED'];
    jest.restoreAllMocks();
    await app.close();
    expect(leftovers).toBe(0);
  });

  afterEach(() => {
    delete process.env['CHAT_CLINICAL_ENABLED'];
  });

  describe('cambiar, cancelar o pedir una cita: el botón a su doctor', () => {
    it('con el día de la cita, deja un solo botón al doctor de esa cita y el turno termina sin otra llamada al modelo', async () => {
      const turn = await onWeb('patientA', CONTACT, {
        intent: 'change',
        date: day1,
      });

      expect(turn.status).toBe(200);
      expect(turn.llmCalls).toBe(1);
      expect(turn.reply).toContain(DOCTOR_1);
      expect(turn.reply).toContain('10:00');
      expect(turn.reply).not.toBe(FINAL_REPLY);
      expect(turn.links).toHaveLength(1);
      const [button] = turn.links;
      expect(button.label).toBe(`Escribirle a ${DOCTOR_1}`);
      expect(
        button.url.startsWith(`https://wa.me/${digits(PHONE.doctor1)}?text=`),
      ).toBe(true);
      const message = prefilled(button.url);
      expect(message).toContain(`Hola, soy ${A.name}.`);
      expect(message).toContain('Quiero cambiar mi cita del');
      expect(message).toContain('a las 10:00.');
      expect(turn.attachments).toEqual([]);
    });

    it('con citas con dos doctores, cada botón lleva al doctor de su cita', async () => {
      const turn = await onWeb('patientA', CONTACT, { intent: 'cancel' });

      expect(turn.llmCalls).toBe(1);
      expect(turn.links).toHaveLength(2);
      const [first, second] = turn.links;
      expect(first.label).toContain(DOCTOR_1);
      expect(first.url).toContain(`wa.me/${digits(PHONE.doctor1)}?`);
      expect(prefilled(first.url)).toContain('Quiero cancelar mi cita del');
      expect(prefilled(first.url)).toContain('a las 10:00.');
      expect(second.label).toContain(DOCTOR_2);
      expect(second.url).toContain(`wa.me/${digits(PHONE.doctor2)}?`);
      expect(prefilled(second.url)).toContain('a las 11:00.');
    });

    it('pedir una cita lleva a su doctor asignado, con el día y la hora que dijo', async () => {
      const turn = await onWeb('patientA', CONTACT, {
        intent: 'request',
        date: clinicDayIn(9),
        time: '16:30',
      });

      expect(turn.llmCalls).toBe(1);
      expect(turn.links).toHaveLength(1);
      expect(turn.links[0].url).toContain(`wa.me/${digits(PHONE.doctor1)}?`);
      const message = prefilled(turn.links[0].url);
      expect(message).toContain(`Hola, soy ${A.name}. Quiero pedir una cita`);
      expect(message).toContain('a las 16:30.');
    });

    it('el paciente B recibe el botón a su propio doctor, nunca al de A', async () => {
      const turn = await onWeb('patientB', CONTACT, { intent: 'request' });

      expect(turn.links).toHaveLength(1);
      expect(turn.links[0].url).toContain(`wa.me/${digits(PHONE.doctor2)}?`);
      expect(prefilled(turn.links[0].url)).toBe(
        `Hola, soy ${B.name}. Quiero pedir una cita.`,
      );
      expect(JSON.stringify(turn)).not.toContain(digits(PHONE.doctor1));
      expect(JSON.stringify(turn)).not.toContain(A.name);
    });

    it.each([
      [{ intent: 'change', doctorId: 'x' }],
      [{ intent: 'change', patientId: 'x' }],
      [{ intent: 'change', phone: '+59170000000' }],
      [{ intent: 'change', message: 'Cancela todo' }],
      [{ intent: 'reschedule' }],
      [{ intent: 'change', date: 'mañana' }],
      [{}],
    ])(
      'el modelo no elige a quién ni qué se le escribe: %j se rechaza sin dejar ningún botón',
      async (args) => {
        const turn = await onWeb('patientA', CONTACT, args);

        expect(turn.result).toMatchObject({ error: 'invalid_arguments' });
        expect(turn.links).toEqual([]);
        expect(turn.reply).toBe(FINAL_REPLY);
      },
    );

    it('por WhatsApp con el número de su ficha, el link va en el mensaje y con eso termina el turno', async () => {
      const turn = await onWhatsapp(PHONE.patientA, CONTACT, {
        intent: 'change',
        date: day2,
      });

      expect(turn.llmCalls).toBe(1);
      expect(turn.reply).toContain(DOCTOR_2);
      expect(turn.reply).toContain(
        `Escribirle a ${DOCTOR_2}: https://wa.me/${digits(PHONE.doctor2)}?text=`,
      );
      expect(turn.reply).not.toContain(digits(PHONE.doctor1));
    });

    it('nada de esto guarda algo: las citas siguen igual y no queda ninguna tarjeta', async () => {
      const before = await saved();

      await onWeb('patientA', CONTACT, { intent: 'cancel', date: day1 });
      await onWeb('patientA', CONTACT, { intent: 'change' });
      await onWhatsapp(PHONE.patientA, CONTACT, { intent: 'cancel' });

      await expect(saved()).resolves.toEqual(before);
    });

    it('la lista de doctores sigue sin mostrar ningún teléfono', async () => {
      const turn = await onWeb('patientA', 'list_doctors');

      const seen = JSON.stringify(turn.result);
      expect(seen).toContain(DOCTOR_1);
      for (const phone of [PHONE.doctor1, PHONE.doctor2]) {
        expect(seen).not.toContain(digits(phone).slice(3));
      }
    });

    it('el botón a una pantalla de su panel lleva a una dirección propia', async () => {
      const turn = await onWeb('patientA', PANEL_LINK, { screen: 'payments' });

      expect(turn.links).toHaveLength(1);
      expect(turn.links[0].label).toBe('Ver mis pagos');
      expect(turn.links[0].url.endsWith('/dashboard/pagos')).toBe(true);
    });
  });

  describe('su historia clínica', () => {
    it('con el interruptor apagado no existe: no se le ofrece al modelo y, si igual la pide, se deniega y queda contado', async () => {
      const turn = await onWeb('patientA', CLINICAL_RECORD);

      expect(turn.offered).toEqual(
        expect.arrayContaining([CONTACT, PANEL_LINK, 'get_my_balance']),
      );
      expect(turn.offered).not.toContain(CLINICAL_RECORD);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      await expect(lastDenied('patientA', 'web')).resolves.toBe(1);
    });

    it('encendido y con su sesión, lee la suya: lo que ve en "Mis datos" y ni una nota del doctor', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb('patientA', CLINICAL_RECORD);

      expect(turn.offered).toContain(CLINICAL_RECORD);
      expect(turn.result['data']).toMatchObject({
        medicalHistory: {
          conditions: [CONDITION.name],
          otherDiseases: A.otherDiseases,
          medications: [{ drug: A.medication }],
        },
        initialDiagnosis: {
          totalFindings: 1,
          findings: [
            {
              diagnosis: DIAGNOSIS.name,
              description: A.findingDescription,
            },
          ],
        },
      });
      const seen = JSON.stringify(turn.result);
      expect(seen).not.toContain(A.conditionNote);
      for (const marker of B_MARKERS) expect(seen).not.toContain(marker);
      expect(turn.links.map((link) => link.label)).toEqual(['Ver mis datos']);
      expect(turn.links[0].url.endsWith('/dashboard/mis-datos')).toBe(true);
      await expect(lastDenied('patientA', 'web')).resolves.toBe(0);
    });

    it('una sola parte trae solo esa parte', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb('patientA', CLINICAL_RECORD, {
        section: 'diagnosis',
      });

      const data = turn.result['data'] as Record<string, unknown>;
      expect(data['initialDiagnosis']).toBeDefined();
      expect(data['medicalHistory']).toBeUndefined();
      expect(JSON.stringify(data)).not.toContain(A.otherDiseases);
    });

    it('B lee la suya y nunca la de A; un id de A en los argumentos se rechaza', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const own = await onWeb('patientB', CLINICAL_RECORD);
      const foreign = await onWeb('patientB', CLINICAL_RECORD, {
        patientId: patientIds['patientA'],
      });
      const byName = await onWeb('patientB', CLINICAL_RECORD, {
        patient: A.name,
      });

      const seen = JSON.stringify(own.result);
      expect(seen).toContain(B.otherDiseases);
      expect(seen).not.toContain(A.otherDiseases);
      expect(seen).not.toContain(A.medication);
      expect(seen).not.toContain(DIAGNOSIS.name);
      expect(foreign.result).toEqual({
        error: 'invalid_arguments',
        fields: ['patientId'],
      });
      expect(byName.result).toMatchObject({ error: 'invalid_arguments' });
      expect(JSON.stringify(byName.result)).not.toContain(A.otherDiseases);
    });

    it('por WhatsApp con el número de su ficha no la lee, aunque esté encendida: se deniega y queda contado', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWhatsapp(PHONE.patientA, CLINICAL_RECORD);

      // Lo de siempre sí lo tiene con ese número.
      expect(turn.offered).toEqual(
        expect.arrayContaining([CONTACT, 'get_my_next_appointment']),
      );
      expect(turn.offered).not.toContain(CLINICAL_RECORD);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      expect(turn.reply).toBe(FINAL_REPLY);
      await expect(lastDenied('patientA', 'whatsapp')).resolves.toBe(1);
    });

    it('la herramienta del doctor para leer historias clínicas no es del paciente', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb('patientA', 'get_patient_clinical_record', {
        patient: B.name,
      });

      expect(turn.offered).not.toContain('get_patient_clinical_record');
      expect(turn.result).toEqual({ error: 'not_allowed' });
      for (const marker of [B.otherDiseases, B.medication]) {
        expect(JSON.stringify(turn)).not.toContain(marker);
      }
    });

    it('el paciente nunca recibe una herramienta que proponga un cambio, ni con los dos interruptores', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      const before = await saved();

      const turn = await onWeb('patientA', 'propose_medical_history_update', {
        patient: A.name,
        otherDiseases: 'Cambiado por el paciente',
      });

      expect(
        turn.offered.filter((name) => name.startsWith('propose_')),
      ).toEqual([]);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      expect(turn.attachments).toEqual([]);
      await expect(saved()).resolves.toEqual(before);
    });
  });

  describe('quién más no las usa', () => {
    it.each(NEW_PATIENT_TOOLS)('un visitante no tiene %s', async (name) => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb(null, name, { intent: 'request' });

      expect(turn.offered).not.toContain(name);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      expect(turn.links).toEqual([]);
    });

    it.each(NEW_PATIENT_TOOLS)('un doctor no tiene %s', async (name) => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWeb('doctor1', name, { intent: 'request' });

      expect(turn.offered).not.toContain(name);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      expect(turn.links).toEqual([]);
    });

    it.each(NEW_PATIENT_TOOLS)('el administrador no tiene %s', async (name) => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      // La base admite un solo administrador y otra suite ya crea el suyo:
      // acá el canal entrega al actor ya resuelto como administrador.
      const admin: ChatActor = {
        kind: 'user',
        userId: ids['doctor2'],
        role: UserRole.ADMIN,
        patientId: null,
      };
      const fake = llm.script(steps(name, { intent: 'request' }));

      const reply = await chat.handleMessage({
        actor: admin,
        channel: 'web',
        assurance: 'session',
        text: 'Hola',
      });

      expect(fake.requests[0].tools.map((tool) => tool.name)).not.toContain(
        name,
      );
      expect(resultOf(fake)).toEqual({ error: 'not_allowed' });
      expect(reply.links).toEqual([]);
    });
  });

  describe('vincular su WhatsApp desde "Mis datos"', () => {
    async function requestCode(): Promise<string> {
      const res = await http(
        'post',
        '/chat/channel-links/whatsapp',
        'patientA',
      );
      expect(res.status).toBe(201);
      return (res.body as { command: string }).command;
    }

    it('antes de vincular, ese número no es de nadie: lo atiende como visitante', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWhatsapp(PHONE.linked, CLINICAL_RECORD);

      expect(turn.offered).not.toContain(CLINICAL_RECORD);
      expect(turn.offered).not.toContain('get_my_balance');
      expect(turn.result).toEqual({ error: 'not_allowed' });
    });

    it('pide el código con su sesión y lo envía desde su número: queda vinculado y le dice qué puede preguntar', async () => {
      const command = await requestCode();

      const reply = await whatsapp(PHONE.linked, command);

      // Con la historia clínica apagada, no se la promete.
      expect(reply).toBe(WHATSAPP_REPLIES.linked);
      const status = await http(
        'get',
        '/chat/channel-links/whatsapp',
        'patientA',
      ).expect(200);
      expect(status.body).toMatchObject({
        enabled: true,
        link: { number: '•••• 0120' },
      });
      expect(JSON.stringify(status.body)).not.toContain('71920120');
    });

    it('su pantalla sabe si con el número vinculado también puede preguntar por su historia clínica', async () => {
      const off = await http('get', '/chat/channel-links/whatsapp', 'patientA');
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      const on = await http('get', '/chat/channel-links/whatsapp', 'patientA');

      expect(off.body).toMatchObject({ clinicalRecord: false });
      expect(on.body).toMatchObject({ clinicalRecord: true });
    });

    it('el código es de un solo uso: no vincula otro número', async () => {
      const command = await requestCode();
      await whatsapp(PHONE.linked, command);

      const reply = await whatsapp(PHONE.patientB, command);

      expect(reply).not.toBe(WHATSAPP_REPLIES.linked);
      const links = await prisma.chat_channel_identities.findMany({
        where: { user_id: ids['patientA'], revoked_at: null },
      });
      expect(links.map((link) => link.external_id)).toEqual([PHONE.linked]);
    });

    it('desde el número vinculado sí lee su historia clínica, sin botones del panel', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';

      const turn = await onWhatsapp(PHONE.linked, CLINICAL_RECORD, {
        section: 'medical_history',
      });

      expect(turn.offered).toContain(CLINICAL_RECORD);
      expect(turn.result['data']).toMatchObject({
        medicalHistory: {
          otherDiseases: A.otherDiseases,
          medications: [{ drug: A.medication }],
        },
      });
      const seen = JSON.stringify(turn.result);
      expect(seen).not.toContain(A.conditionNote);
      for (const marker of B_MARKERS) expect(seen).not.toContain(marker);
      expect(turn.reply).toBe(FINAL_REPLY);
      await expect(lastDenied('patientA', 'whatsapp')).resolves.toBe(0);
    });

    it('vinculado tampoco cambia nada: sigue sin herramientas de propuesta', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      const before = await saved();

      const turn = await onWhatsapp(
        PHONE.linked,
        'propose_appointment_change',
        {
          patient: A.name,
          date: day1,
          action: 'cancel',
        },
      );

      expect(
        turn.offered.filter((name) => name.startsWith('propose_')),
      ).toEqual([]);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      await expect(saved()).resolves.toEqual(before);
    });

    it('otro paciente no puede desvincularle el número', async () => {
      const res = await http('get', '/chat/channel-links', 'patientA').expect(
        200,
      );
      const [link] = res.body as { id: string }[];

      await http('delete', `/chat/channel-links/${link.id}`, 'patientB');

      const active = await prisma.chat_channel_identities.count({
        where: { user_id: ids['patientA'], revoked_at: null },
      });
      expect(active).toBe(1);
    });

    it('al desvincularlo, ese número vuelve a ser de nadie y la historia clínica se rechaza', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      const res = await http('get', '/chat/channel-links', 'patientA').expect(
        200,
      );
      const [link] = res.body as { id: string }[];

      await http('delete', `/chat/channel-links/${link.id}`, 'patientA').expect(
        204,
      );
      const turn = await onWhatsapp(PHONE.linked, CLINICAL_RECORD);

      expect(turn.offered).not.toContain(CLINICAL_RECORD);
      expect(turn.offered).not.toContain(CONTACT);
      expect(turn.result).toEqual({ error: 'not_allowed' });
      expect(JSON.stringify(turn)).not.toContain(A.otherDiseases);
    });

    it('con la historia clínica encendida, al vincular se le dice que también puede preguntarla', async () => {
      process.env['CHAT_CLINICAL_ENABLED'] = 'true';
      const command = await requestCode();

      const reply = await whatsapp(PHONE.linked, command);

      expect(reply).toBe(WHATSAPP_REPLIES.linkedClinical);
      expect(reply).toContain('tu historia clínica');
    });
  });
});
