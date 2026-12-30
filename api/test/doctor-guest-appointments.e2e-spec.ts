import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.config';
import { AccessTokenVerifier } from '../src/auth/domain/AccessTokenVerifier';
import { PrismaService } from '../src/shared/prisma/prisma.service';
import { FakeAccessTokenVerifier } from './support/fake-access-token-verifier';

/**
 * El doctor le da hora a alguien que todavía no tiene ficha, solo con su
 * nombre (y su teléfono, si lo dio), y la cita se une a la ficha cuando la persona llega.
 */

// Datos propios: jest corre los e2e en paralelo sobre la misma base.
const DOMAIN = '@e2e-guest-appointments.test';
// Un lunes lejano: no cae en las ventanas de los reportes de otros e2e.
const MONDAY = '2031-01-06';
const PHONE = '+59169300417';

interface AppointmentBody {
  id: string;
  status: string;
  patientId: string | null;
  patientFirstName: string | null;
  guestFirstName: string | null;
  guestLastNamePaternal: string | null;
  guestPhone: string | null;
}

describe('Citas a personas sin ficha (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let doctorId: string;
  let patientId: string;
  let otherPatientId: string;
  const verifier = new FakeAccessTokenVerifier();

  async function cleanup(): Promise<void> {
    const users = await prisma.users.findMany({
      where: { email: { endsWith: DOMAIN } },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    await prisma.appointments.deleteMany({ where: { doctor_id: { in: ids } } });
    await prisma.patients.deleteMany({ where: { user_id: { in: ids } } });
    await prisma.users.deleteMany({ where: { id: { in: ids } } });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
  ): Promise<string> {
    const authUserId = randomUUID();
    verifier.register(`token-guest-${key}`, authUserId);
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: key,
      },
    });
    return user.id;
  }

  async function createPatient(
    key: string,
    firstName: string,
  ): Promise<string> {
    const patient = await prisma.patients.create({
      data: {
        user_id: await createUser(key, 'patient'),
        first_name: firstName,
        last_name_paternal: 'Vargas',
      },
    });
    return patient.id;
  }

  const as = (key: string) => ({ Authorization: `Bearer token-guest-${key}` });
  const http = () => request(app.getHttpServer());
  const at = (hhmm: string) => `${MONDAY}T${hhmm}:00-04:00`;
  const book = (hhmm: string, firstName: string) =>
    http()
      .post('/appointments/doctor')
      .set(as('doctor'))
      .send({
        guest: { firstName, lastNamePaternal: 'Vargas', phone: PHONE },
        appointmentDatetime: at(hhmm),
        durationMinutes: 30,
      });
  const link = (id: string, patient: string, who = 'doctor') =>
    http()
      .post(`/appointments/doctor/${id}/patient`)
      .set(as(who))
      .send({ patientId: patient });

  beforeAll(async () => {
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

    doctorId = await createUser('doctor', 'odontologist');
    await createUser('otro-doctor', 'odontologist');
    patientId = await createPatient('lucia', 'Lucía');
    otherPatientId = await createPatient('mario', 'Mario');
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  let guestAppointment: string;

  it('le da hora con su nombre y su teléfono, y queda en la agenda sin ficha', async () => {
    const res = await book('09:00', 'lucía').expect(201);
    const created = res.body as AppointmentBody;
    guestAppointment = created.id;
    expect(created).toMatchObject({
      status: 'confirmed',
      patientId: null,
      guestFirstName: 'Lucía',
      guestLastNamePaternal: 'Vargas',
      guestPhone: PHONE,
    });

    const read = await http()
      .get(`/appointments/doctor/${created.id}`)
      .set(as('doctor'))
      .expect(200);
    expect(read.body).toEqual(created);
    const agenda = await http()
      .get('/appointments')
      .query({ from: MONDAY, to: '2031-01-07' })
      .set(as('doctor'))
      .expect(200);
    expect((agenda.body as AppointmentBody[]).map((a) => a.id)).toContain(
      created.id,
    );
  });

  it('el mismo teléfono sirve para otra persona: una mamá con dos hijos', async () => {
    await book('10:00', 'Mario').expect(201);
  });

  it('no pisa otra cita', async () => {
    await book('09:15', 'Pedro').expect(409);
  });

  it('sin teléfono también se agenda, a más de una persona', async () => {
    const bookWithoutPhone = (hhmm: string, firstName: string) =>
      http()
        .post('/appointments/doctor')
        .set(as('doctor'))
        .send({
          guest: { firstName, lastNamePaternal: 'Vargas' },
          appointmentDatetime: at(hhmm),
        });
    const first = await bookWithoutPhone('11:00', 'Pedro').expect(201);
    await bookWithoutPhone('12:00', 'Carla').expect(201);
    expect(first.body).toMatchObject({
      guestFirstName: 'Pedro',
      guestPhone: null,
    });
  });

  it('una reserva web con ese teléfono no se bloquea; dos reservas web sí', async () => {
    const web = (hhmm: string) =>
      prisma.appointments.create({
        data: {
          doctor_id: doctorId,
          appointment_datetime: new Date(at(hhmm)),
          status: 'held',
          source: 'public_web',
          guest_phone: PHONE,
        },
      });
    await expect(web('14:00')).resolves.toMatchObject({ status: 'held' });
    await expect(web('15:00')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('otro doctor no la ve ni la une', async () => {
    await http()
      .get(`/appointments/doctor/${guestAppointment}`)
      .set(as('otro-doctor'))
      .expect(404);
    await link(guestAppointment, patientId, 'otro-doctor').expect(404);
    await link(guestAppointment, patientId, 'lucia').expect(403);
  });

  it('al unirla a su ficha, la cita es del paciente y él la ve', async () => {
    await link(guestAppointment, randomUUID()).expect(404);
    const res = await link(guestAppointment, patientId).expect(200);
    expect(res.body).toMatchObject({
      id: guestAppointment,
      patientId,
      patientFirstName: 'Lucía',
    });

    const mine = await http()
      .get('/patients/me/appointments')
      .set(as('lucia'))
      .expect(200);
    expect(JSON.stringify(mine.body)).toContain(guestAppointment);
  });

  it('repetirlo no falla, pero nunca pasa a ser de otro paciente', async () => {
    await link(guestAppointment, patientId).expect(200);
    await link(guestAppointment, otherPatientId).expect(409);
  });

  it('una cita cancelada no se une', async () => {
    const { id } = (await book('16:00', 'Mario').expect(201))
      .body as AppointmentBody;
    await http()
      .post(`/appointments/doctor/${id}/cancel`)
      .set(as('doctor'))
      .send({})
      .expect(200);
    await link(id, otherPatientId).expect(409);
  });
});
