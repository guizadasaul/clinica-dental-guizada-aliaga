import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { SupabaseAdminService } from '../src/auth/infrastructure/SupabaseAdminService';
import { AdminDoctorsService } from '../src/admin/application/admin-doctors.service';
import { ActorResolver } from '../src/chatbot/application/actor-resolver';
import { ChannelLinkingService } from '../src/chatbot/application/channel-linking.service';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';
import { FakeSupabaseAdmin } from './support/fake-supabase-admin';

/**
 * Un número de teléfono, una sola persona, por cada camino que lo guarda. El
 * asistente reconoce a quien escribe por WhatsApp por su número: con dos
 * dueños no reconoce a ninguno.
 */
const DOMAIN = '@e2e-un-telefono.test';
const phone = (n: number) => `+5916930010${n}`;
const TAKEN = phone(0);

interface Person {
  id: string;
  token: string;
  patientId: string | null;
}

describe('Un teléfono por persona (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let actors: ActorResolver;
  let url: string;
  const verifier = new FakeAccessTokenVerifier();
  const supabase = new FakeSupabaseAdmin();
  let doctor: Person;
  // Las rutas del administrador se prueban por su servicio: solo puede haber
  // un admin en la base y lo crea la suite de seguridad del chatbot.
  let adminDoctors: AdminDoctorsService;

  async function cleanup(): Promise<void> {
    const users = await prisma.users.findMany({
      where: { email: { endsWith: DOMAIN } },
      select: { id: true },
    });
    const ids = users.map((user) => user.id);
    const patients = await prisma.patients.findMany({
      where: {
        OR: [{ user_id: { in: ids } }, { assigned_doctor_id: { in: ids } }],
      },
      select: { id: true, user_id: true },
    });
    await prisma.patients.deleteMany({
      where: { id: { in: patients.map((patient) => patient.id) } },
    });
    await prisma.doctor_profiles.deleteMany({
      where: { user_id: { in: ids } },
    });
    await prisma.users.deleteMany({
      where: { id: { in: [...ids, ...patients.map((p) => p.user_id)] } },
    });
  }

  async function person(
    key: string,
    role: 'patient' | 'odontologist',
    extra: { phone?: string; shared?: boolean; account?: boolean } = {},
  ): Promise<Person> {
    const authUserId = extra.account === false ? null : randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: key,
        phone: extra.phone ?? null,
        phone_shared: extra.shared ?? false,
        ...(role === 'odontologist' && { doctor_profiles: { create: {} } }),
      },
    });
    if (authUserId) {
      verifier.register(`token-${key}`, authUserId, {
        email: `${key}${DOMAIN}`,
      });
    }
    const patient =
      role === 'patient'
        ? await prisma.patients.create({
            data: {
              user_id: user.id,
              first_name: key,
              last_name_paternal: 'Prueba',
            },
          })
        : null;
    return {
      id: user.id,
      token: `token-${key}`,
      patientId: patient?.id ?? null,
    };
  }

  function send(
    method: 'post' | 'patch',
    path: string,
    who: Person,
    body: object = {},
  ) {
    return request(url)
      [method](path)
      .set('Authorization', `Bearer ${who.token}`)
      .send(body);
  }

  function newPatient(overrides: Record<string, unknown> = {}) {
    return {
      firstName: 'Nuevo',
      lastNamePaternal: 'Paciente',
      birthDate: '2018-05-10',
      birthPlace: 'Cochabamba',
      sex: 'femenino',
      occupation: 'Estudiante',
      address: 'Calle Falsa 123',
      zona: 'Centro',
      ciudad: 'Quillacollo',
      emergencyContactFirstName: 'Contacto',
      emergencyContactLastName: 'Emergencia',
      emergencyContactPhone: TAKEN,
      emergencyContactRelationship: 'Madre',
      documentType: 'ci',
      dni: String(Math.floor(1_000_000 + Math.random() * 8_999_999)),
      ...overrides,
    };
  }

  const phoneOf = async (id: string) =>
    (await prisma.users.findUniqueOrThrow({ where: { id } })).phone;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .overrideProvider(SupabaseAdminService)
      .useValue(supabase)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = await app.getUrl();
    prisma = app.get(PrismaService);
    actors = app.get(ActorResolver);
    adminDoctors = app.get(AdminDoctorsService);
    await cleanup();
    doctor = await person('doctora', 'odontologist');
    // Guardado como antes, sin el "+": es el mismo número.
    await person('duena', 'patient', { phone: TAKEN.slice(1) });
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  describe('un número que ya es de otra persona se rechaza', () => {
    it('al registrar un paciente, y dice de quién es', async () => {
      const res = await send(
        'post',
        '/patients',
        doctor,
        newPatient({ phone: TAKEN }),
      ).expect(409);
      expect((res.body as { message: string }).message).toContain(
        'Ese teléfono ya es de duena Prueba',
      );
    });

    it('al editar la ficha', async () => {
      const other = await person('otra-ficha', 'patient', { account: false });

      await send('patch', `/patients/${other.patientId}`, doctor, {
        phone: TAKEN,
      }).expect(409);
      await expect(phoneOf(other.id)).resolves.toBeNull();
    });

    it('en «Mis datos», sin decirle al paciente de quién es', async () => {
      const patient = await person('curioso', 'patient');

      const res = await send('patch', '/patients/me/contact', patient, {
        phone: TAKEN,
      }).expect(409);
      expect(JSON.stringify(res.body)).not.toContain('duena');
      await expect(phoneOf(patient.id)).resolves.toBeNull();
    });

    it('en el perfil del doctor, y cuando lo carga el administrador', async () => {
      const res = await send('patch', '/doctors/me', doctor, {
        phone: TAKEN,
      }).expect(409);
      // El doctor ve todas las fichas: saber de quién es le deja corregirlo.
      expect((res.body as { message: string }).message).toContain(
        'Ese teléfono ya es de duena Prueba',
      );

      await expect(
        adminDoctors.updateDoctor(doctor.id, { phone: TAKEN }),
      ).rejects.toThrow('Ese teléfono ya es de duena Prueba');
      await expect(
        adminDoctors.createDoctor({
          displayName: 'Dra. Nueva Prueba',
          firstName: 'Nueva',
          lastNamePaternal: 'Prueba',
          lastNameMaternal: null,
          email: `nueva${DOMAIN}`,
          phone: TAKEN,
          specialty: null,
          bio: null,
          photoUrl: null,
          displayOrder: null,
          scheduleBlocks: [],
        }),
      ).rejects.toThrow('Ese teléfono ya es de duena Prueba');
      await expect(phoneOf(doctor.id)).resolves.toBeNull();
    });

    it('al registrarse con una invitación, sin crear la cuenta', async () => {
      const invited = await person('invitado', 'patient', { account: false });
      const inviteToken = randomBytes(32).toString('base64url');
      await prisma.patient_invites.create({
        data: {
          user_id: invited.id,
          channel: 'whatsapp',
          token_hash: createHash('sha256').update(inviteToken).digest('hex'),
          expires_at: new Date(Date.now() + 60 * 60_000),
        },
      });

      await request(url)
        .post('/auth/register/phone')
        .send({ phone: TAKEN, password: 'una-clave-segura', inviteToken })
        .expect(409);
      expect(supabase.phoneUsers.size).toBe(0);
    });
  });

  it('dos personas guardan el mismo número a la vez: solo una se lo queda', async () => {
    const people = await Promise.all(
      [1, 2, 3, 4].map((n) =>
        person(`a-la-vez-${n}`, 'patient', { account: false }),
      ),
    );

    const results = await Promise.all(
      people.map((p) =>
        send('patch', `/patients/${p.patientId}`, doctor, { phone: phone(1) }),
      ),
    );

    expect(results.map((res) => res.status).sort()).toEqual([
      200, 409, 409, 409,
    ]);
    await expect(
      prisma.users.count({ where: { phone: phone(1), is_active: true } }),
    ).resolves.toBe(1);
  });

  it('un hijo se registra sin teléfono ni correo, con su mamá de contacto', async () => {
    const res = await send('post', '/patients', doctor, newPatient()).expect(
      201,
    );

    expect(res.body).toMatchObject({
      phone: null,
      email: null,
      emergencyContactPhone: TAKEN,
    });
  });

  describe('un número que ya estaba repetido', () => {
    it('no se reconoce por WhatsApp hasta que queda en una sola ficha', async () => {
      const mother = await person('mama', 'patient', {
        phone: phone(2),
        shared: true,
      });
      const child = await person('hijo', 'patient', {
        phone: phone(2),
        shared: true,
        account: false,
      });
      await expect(
        actors.fromChannelSender('whatsapp', phone(2)),
      ).resolves.toMatchObject({ match: 'ambiguous' });
      const before = await request(url)
        .get(`/patients/${mother.patientId}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .expect(200);
      expect(before.body).toMatchObject({
        patient: { phoneShared: true },
      });

      const res = await send('patch', `/patients/${child.patientId}`, doctor, {
        phone: null,
      }).expect(200);

      expect(res.body).toMatchObject({ phone: null, phoneShared: false });
      await expect(
        prisma.users.findUniqueOrThrow({ where: { id: mother.id } }),
      ).resolves.toMatchObject({ phone: phone(2), phone_shared: false });
      await expect(
        actors.fromChannelSender('whatsapp', phone(2)),
      ).resolves.toMatchObject({
        match: 'patient',
        actor: { userId: mother.id },
      });
    });
  });

  it('al cambiar de número, el anterior deja de ser esa persona por WhatsApp', async () => {
    const patient = await person('cambia', 'patient', { phone: phone(3) });
    await prisma.chat_channel_identities.create({
      data: {
        user_id: patient.id,
        channel: 'whatsapp',
        external_id: phone(3),
        verified_at: new Date(),
      },
    });

    await send('patch', '/patients/me/contact', patient, {
      phone: phone(4),
    }).expect(200);

    await expect(
      actors.fromChannelSender('whatsapp', phone(3)),
    ).resolves.toMatchObject({ match: 'unknown' });
    await expect(
      actors.fromChannelSender('whatsapp', phone(4)),
    ).resolves.toMatchObject({ actor: { userId: patient.id } });
  });

  it('vincular otro número suelta el que tenía vinculado', async () => {
    const patient = await person('vincula', 'patient');
    const linking = app.get(ChannelLinkingService);
    for (const number of [phone(5), phone(6)]) {
      const res = await send(
        'post',
        '/chat/channel-links/whatsapp',
        patient,
      ).expect(201);
      const { code } = res.body as { code: string };
      await linking.redeem('whatsapp', number, code);
    }

    const active = await prisma.chat_channel_identities.findMany({
      where: { user_id: patient.id, revoked_at: null },
    });
    expect(active.map((link) => link.external_id)).toEqual([phone(6)]);
  });

  it('un doctor de baja cuyo número ya tiene otra persona vuelve sin teléfono', async () => {
    const returning = await person('vuelve', 'odontologist', {
      phone: phone(7),
    });
    await adminDoctors.deactivateDoctor(returning.id);
    await person('nuevo-dueno', 'patient', { phone: phone(7) });

    await expect(
      adminDoctors.reactivateDoctor(returning.id),
    ).resolves.toMatchObject({ isActive: true, phone: null });
  });

  it('la guía de primeros pasos queda vista una sola vez', async () => {
    const me = () =>
      request(url)
        .get('/auth/me')
        .set('Authorization', `Bearer ${doctor.token}`)
        .expect(200);
    expect((await me()).body).toMatchObject({ guideSeenAt: null });

    await send('post', '/auth/me/guide-seen', doctor).expect(204);
    const first = ((await me()).body as { guideSeenAt: string }).guideSeenAt;
    expect(first).toEqual(expect.any(String));

    await send('post', '/auth/me/guide-seen', doctor).expect(204);
    expect((await me()).body).toMatchObject({ guideSeenAt: first });
    await request(url).post('/auth/me/guide-seen').expect(401);
  });
});
