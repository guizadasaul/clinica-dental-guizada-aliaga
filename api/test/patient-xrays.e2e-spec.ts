import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { XrayStorage } from '../src/xrays/domain/XrayStorage';
import { XraysService } from '../src/xrays/application/xrays.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';
import { FakeXrayStorage } from './support/fake-xray-storage';

/**
 * Radiografías de la ficha: el doctor pide a dónde subir, el navegador manda
 * el archivo directo a R2 (acá, un doble en memoria) y al guardar la API
 * comprueba lo que llegó. Solo para odontólogos.
 */

// Datos propios: jest corre los e2e en paralelo sobre la misma base.
const DOMAIN = '@e2e-xrays.test';
const DIAGNOSIS_CODE = 'e2e_xrays_diagnosis';

const JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
  Buffer.alloc(200),
]);

interface FixtureUser {
  id: string;
  token: string;
}

type FixturePatient = FixtureUser & { patientId: string };

interface TicketBody {
  id: string;
  uploadUrl: string;
  thumbnailUploadUrl: string | null;
}

interface XrayBody {
  id: string;
  takenDate: string;
  toothNumbers: number[];
  notes: string | null;
  fileUrl: string;
  thumbnailUrl: string | null;
}

interface ListBody {
  enabled: boolean;
  xrays: XrayBody[];
  requests: { requestedAt: string; toothNumbers: number[] }[];
}

describe('Radiografías del paciente (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let doctor: FixtureUser;
  let patient: FixturePatient;
  let otherPatient: FixturePatient;
  const verifier = new FakeAccessTokenVerifier();
  const storage = new FakeXrayStorage();

  async function cleanupFixtures(): Promise<void> {
    // Las radiografías y los exámenes caen en cascada con la ficha.
    await prisma.patients.deleteMany({
      where: { users: { email: { endsWith: DOMAIN } } },
    });
    await prisma.diagnoses.deleteMany({ where: { code: DIAGNOSIS_CODE } });
    await prisma.diagnosis_categories.deleteMany({
      where: { code: DIAGNOSIS_CODE },
    });
    await prisma.users.deleteMany({ where: { email: { endsWith: DOMAIN } } });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
  ): Promise<FixtureUser> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: { auth_user_id: authUserId, email: `${key}${DOMAIN}`, role },
    });
    verifier.register(`token-${key}`, authUserId);
    return { id: user.id, token: `token-${key}` };
  }

  async function createPatient(key: string): Promise<FixturePatient> {
    const user = await createUser(key, 'patient');
    const record = await prisma.patients.create({
      data: { user_id: user.id, first_name: key, last_name_paternal: 'E2E' },
    });
    return { ...user, patientId: record.id };
  }

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    { as = doctor, of = patient } = {},
  ) =>
    request(app.getHttpServer())
      [method](`/patients/${of.patientId}/xrays${path}`)
      .set('Authorization', `Bearer ${as.token}`);

  async function start(body: Buffer, contentType = 'image/jpeg') {
    const response = await call('post', '/uploads')
      .send({
        files: [
          {
            fileName: 'molar.jpg',
            contentType,
            sizeBytes: body.length,
            hasThumbnail: true,
          },
        ],
      })
      .expect(201);
    return (response.body as TicketBody[])[0];
  }

  async function upload(toothNumbers: number[] = []): Promise<XrayBody> {
    const ticket = await start(JPEG);
    storage.put(ticket.uploadUrl, JPEG);
    storage.put(ticket.thumbnailUploadUrl!, JPEG);
    const response = await call('post', `/${ticket.id}/complete`)
      .send({ takenDate: '2026-12-20', toothNumbers, notes: 'Control' })
      .expect(200);
    return response.body as XrayBody;
  }

  async function list(): Promise<ListBody> {
    const response = await call('get', '').expect(200);
    return response.body as ListBody;
  }

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AccessTokenVerifier)
      .useValue(verifier)
      .overrideProvider(XrayStorage)
      .useValue(storage)
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configureApp(app);
    await app.listen(0, '127.0.0.1');

    prisma = moduleFixture.get(PrismaService);
    await cleanupFixtures();
    doctor = await createUser('doctor', 'odontologist');
    patient = await createPatient('patient');
    otherPatient = await createPatient('other');
  });

  afterEach(async () => {
    storage.objects.clear();
    await prisma.xray_documents.deleteMany({
      where: { patient_id: patient.patientId },
    });
  });

  afterAll(async () => {
    await cleanupFixtures();
    await app.close();
  });

  it('sube, lista, corrige, elimina y deshace', async () => {
    const saved = await upload([37, 36]);
    expect(saved).toMatchObject({ toothNumbers: [36, 37], notes: 'Control' });
    expect(saved.takenDate.slice(0, 10)).toBe('2026-12-20');
    expect(saved.fileUrl).toContain(
      `patients/${patient.patientId}/xrays/${saved.id}/original`,
    );
    expect(saved.thumbnailUrl).toContain('/thumbnail');

    await call('put', `/${saved.id}`)
      .send({ takenDate: '2026-11-02', toothNumbers: [11] })
      .expect(200);
    const [corrected] = (await list()).xrays;
    expect(corrected).toMatchObject({ toothNumbers: [11], notes: null });
    expect(corrected.takenDate.slice(0, 10)).toBe('2026-11-02');

    await call('delete', `/${saved.id}`).expect(204);
    expect((await list()).xrays).toEqual([]);
    // El archivo se conserva: por eso se puede deshacer.
    expect(storage.objects.size).toBe(2);
    await call('delete', `/${saved.id}`).expect(404);

    await call('post', `/${saved.id}/restore`).expect(200);
    expect((await list()).xrays).toHaveLength(1);
  });

  it('una subida sin terminar no aparece, y guardar dos veces no duplica', async () => {
    const ticket = await start(JPEG);
    expect((await list()).xrays).toEqual([]);

    const details = { takenDate: '2026-12-20', toothNumbers: [36] };
    await call('post', `/${ticket.id}/complete`).send(details).expect(422);

    storage.put(ticket.uploadUrl, JPEG);
    const responses = await Promise.all(
      [1, 2, 3].map(() =>
        call('post', `/${ticket.id}/complete`).send(details).expect(200),
      ),
    );
    expect(new Set(responses.map((r) => (r.body as XrayBody).id)).size).toBe(1);
    // La miniatura no llegó: se guarda igual, sin ella.
    const { xrays } = await list();
    expect(xrays).toHaveLength(1);
    expect(xrays[0]).toMatchObject({ toothNumbers: [36], thumbnailUrl: null });
  });

  it('un archivo disfrazado se rechaza y no deja rastro', async () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    const ticket = await start(html);
    storage.put(ticket.uploadUrl, html);

    await call('post', `/${ticket.id}/complete`)
      .send({ takenDate: '2026-12-20', toothNumbers: [] })
      .expect(422);

    expect(storage.objects.size).toBe(0);
    await expect(
      prisma.xray_documents.count({ where: { id: ticket.id } }),
    ).resolves.toBe(0);
  });

  it('el paciente no entra, ni siquiera a las suyas', async () => {
    const saved = await upload();

    await call('get', '', { as: patient }).expect(403);
    await call('delete', `/${saved.id}`, { as: patient }).expect(403);
  });

  it('una radiografía no se alcanza desde la ficha de otro paciente', async () => {
    const saved = await upload();
    const details = { takenDate: '2026-12-20', toothNumbers: [] };

    await call('put', `/${saved.id}`, { of: otherPatient })
      .send(details)
      .expect(404);
    await call('delete', `/${saved.id}`, { of: otherPatient }).expect(404);
    expect((await list()).xrays).toHaveLength(1);
  });

  it('muestra lo pedido en el diagnóstico hasta que se sube', async () => {
    const category = await prisma.diagnosis_categories.create({
      data: { code: DIAGNOSIS_CODE, name: 'E2E', display_order: 999 },
    });
    const diagnosis = await prisma.diagnoses.create({
      data: {
        code: DIAGNOSIS_CODE,
        name: 'Diagnóstico E2E',
        scope: 'single_tooth',
        color: '#000000',
        category_id: category.id,
        display_order: 1,
      },
    });
    await prisma.dental_exams.create({
      data: {
        patient_id: patient.patientId,
        version: 1,
        kind: 'diagnosis',
        recorded_by: doctor.id,
        dental_exam_findings: {
          create: [
            {
              diagnosis_id: diagnosis.id,
              tooth_number: 36,
              xray_requested: true,
            },
            { diagnosis_id: diagnosis.id, tooth_number: 11 },
          ],
        },
      },
    });

    expect((await list()).requests).toEqual([
      { requestedAt: expect.any(String) as string, toothNumbers: [36] },
    ]);
    await upload([36]);
    expect((await list()).requests).toEqual([]);
  });

  it('la limpieza diaria descarta solo lo que quedó a medias', async () => {
    const saved = await upload();
    const ticket = await start(JPEG);
    storage.put(ticket.uploadUrl, JPEG);
    // Fecha vieja solo en esta fila: otras suites comparten la base.
    await prisma.xray_documents.update({
      where: { id: ticket.id },
      data: { created_at: new Date('2020-01-01') },
    });

    await app.get(XraysService).purgeAbandoned(new Date('2020-01-02'));

    expect((await list()).xrays.map((x) => x.id)).toEqual([saved.id]);
    expect([...storage.objects.keys()].join()).not.toContain(ticket.id);
  });
});
