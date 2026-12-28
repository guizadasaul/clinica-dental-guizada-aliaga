import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { SupabaseAdminService } from '../src/auth/infrastructure/SupabaseAdminService';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';
import { FakeSupabaseAdmin } from './support/fake-supabase-admin';

/**
 * Endpoints de los paneles para el celular: la ficha de un paciente por id
 * (GET /patients/:id, para su página propia) y "Mis datos" del paciente
 * (PATCH /patients/me/contact), y la lista de comentarios publicados del
 * administrador (solo se prueba el 403: hay una sola fila de admin posible).
 */

// Datos propios: jest corre los e2e en paralelo (ver CLI-102).
const DOMAIN = '@e2e-panel-ux.test';

interface Fixture {
  userId: string;
  token: string;
  patientId?: string;
}

describe('Endpoints de los paneles (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  const verifier = new FakeAccessTokenVerifier();
  const supabaseAdmin = new FakeSupabaseAdmin();
  let doctor: Fixture;
  let emailPatient: Fixture;
  let phonePatient: Fixture;

  async function cleanup(): Promise<void> {
    await prisma.patients.deleteMany({
      where: { users: { email: { endsWith: DOMAIN } } },
    });
    await prisma.patients.deleteMany({
      where: { users: { display_name: { startsWith: 'E2E panel' } } },
    });
    await prisma.users.deleteMany({
      where: {
        OR: [
          { email: { endsWith: DOMAIN } },
          { display_name: { startsWith: 'E2E panel' } },
        ],
      },
    });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
    login: { email?: string; phone?: string },
  ): Promise<Fixture> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: login.email ?? null,
        phone: login.phone ?? null,
        role,
        display_name: `E2E panel ${key}`,
      },
    });
    const token = `token-panel-${key}`;
    verifier.register(token, authUserId, login);
    if (role === 'odontologist') {
      return { userId: user.id, token };
    }
    const patient = await prisma.patients.create({
      data: { user_id: user.id, first_name: key, last_name_paternal: 'E2E' },
    });
    return { userId: user.id, token, patientId: patient.id };
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .overrideProvider(SupabaseAdminService)
      .useValue(supabaseAdmin)
      .compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    prisma = moduleFixture.get(PrismaService);
    await cleanup();
    doctor = await createUser('doctor', 'odontologist', {
      email: `doctor${DOMAIN}`,
    });
    emailPatient = await createUser('correo', 'patient', {
      email: `correo${DOMAIN}`,
    });
    phonePatient = await createUser('telefono', 'patient', {
      phone: '+59170099001',
    });
  }, 60000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  describe('GET /patients/:id', () => {
    it('el doctor ve la ficha con su cuenta', async () => {
      const res = await request(app.getHttpServer())
        .get(`/patients/${emailPatient.patientId}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .expect(200);

      expect(res.body).toMatchObject({
        userId: emailPatient.userId,
        hasAccount: true,
        dentalExamsCount: 0,
        patient: { id: emailPatient.patientId, firstName: 'correo' },
      });
    });

    it('un id que no existe es 404 y un paciente no puede ver fichas (403)', async () => {
      await request(app.getHttpServer())
        .get(`/patients/${randomUUID()}`)
        .set('Authorization', `Bearer ${doctor.token}`)
        .expect(404);
      await request(app.getHttpServer())
        .get(`/patients/${phonePatient.patientId}`)
        .set('Authorization', `Bearer ${emailPatient.token}`)
        .expect(403);
    });
  });

  describe('PATCH /patients/me/contact', () => {
    it('quien entra con correo cambia su teléfono, no su correo', async () => {
      await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${emailPatient.token}`)
        .send({ email: `otro${DOMAIN}` })
        .expect(400);

      const res = await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${emailPatient.token}`)
        .send({ phone: '+59170099002' })
        .expect(200);
      expect((res.body as { phone: string }).phone).toBe('+59170099002');

      const user = await prisma.users.findUniqueOrThrow({
        where: { id: emailPatient.userId },
      });
      expect(user.phone).toBe('+59170099002');
      expect(user.email).toBe(`correo${DOMAIN}`);
    });

    it('quien entra con teléfono agrega su correo, pero no cambia ese teléfono', async () => {
      await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${phonePatient.token}`)
        .send({ phone: '+59170099003' })
        .expect(400);

      await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${phonePatient.token}`)
        .send({ email: `telefono${DOMAIN}` })
        .expect(200);
      const user = await prisma.users.findUniqueOrThrow({
        where: { id: phonePatient.userId },
      });
      expect(user.email).toBe(`telefono${DOMAIN}`);
      expect(user.phone).toBe('+59170099001');
    });

    it('un correo de otra cuenta es 409 sin nombrar a nadie', async () => {
      const res = await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${phonePatient.token}`)
        .send({ email: `correo${DOMAIN}` })
        .expect(409);
      expect((res.body as { message: string }).message).toBe(
        'Ese correo ya está en uso en otra cuenta.',
      );
    });

    it('un teléfono inválido es 400 y un doctor no puede usarlo (403)', async () => {
      await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${emailPatient.token}`)
        .send({ phone: 'no es un teléfono' })
        .expect(400);
      await request(app.getHttpServer())
        .patch('/patients/me/contact')
        .set('Authorization', `Bearer ${doctor.token}`)
        .send({ phone: '+59170099004' })
        .expect(403);
    });
  });

  it('GET /admin/testimonials/approved es solo del administrador', async () => {
    await request(app.getHttpServer())
      .get('/admin/testimonials/approved')
      .set('Authorization', `Bearer ${doctor.token}`)
      .expect(403);
  });
});
