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
 * GET /patients/briefs?ids=: lo que el Inicio del doctor muestra de cada
 * paciente del día (antecedentes con medicamentos y embarazo, si tiene
 * diagnóstico y su última visita), pedido de una vez por varias fichas y solo
 * para odontólogos.
 */

// Datos propios: jest corre los e2e en paralelo sobre la misma base.
const DOMAIN = '@e2e-briefs.test';
const CATEGORY_CODE = 'e2e_briefs_category';
const TREATMENT_CODE = 'e2e_briefs_treatment';
const TREATMENT_NAME = 'Tratamiento E2E briefs';
// Insertadas al revés que su display_order, para ver que la respuesta ordena.
const CONDITION_CODES = ['asma', 'diabetes', 'alergias'];
// Cargados en este orden, que no es el alfabético: la respuesta lo respeta.
const MEDICATIONS = ['Warfarina 5 mg', 'Ácido fólico'];

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

interface FixtureUser {
  id: string;
  authUserId: string;
  token: string;
}

type FixturePatient = FixtureUser & { patientId: string };

interface BriefBody {
  patientId: string;
  hasMedicalHistory: boolean;
  conditions: string[];
  otherDiseases: string | null;
  anesthesiaReactions: boolean | null;
  medications: string[];
  pregnant: boolean;
  dentalExamsCount: number;
  lastVisit: { date: string; treatmentName: string | null } | null;
}

/** Inicio de hoy en Bolivia (UTC-4, sin horario de verano). */
function boliviaTodayStart(): Date {
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/La_Paz',
  }).format(new Date());
  return new Date(`${day}T00:00:00-04:00`);
}

describe('Resumen de pacientes para el Inicio del doctor (e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let doctor: FixtureUser;
  let complete: FixturePatient;
  let empty: FixturePatient;
  let onlyVisit: FixturePatient;
  let pregnant: FixturePatient;
  let deleted: FixturePatient;
  let conditionNames: string[];
  const verifier = new FakeAccessTokenVerifier();
  const todayStart = boliviaTodayStart();
  // Ayer a las 15:00 de Bolivia.
  const lastVisitAt = new Date(todayStart.getTime() - 9 * HOUR_MS);
  const onlyVisitAt = new Date(todayStart.getTime() - 3 * DAY_MS);

  const fixtureUsers = { email: { endsWith: DOMAIN } };
  const fixturePatients = { patients: { users: fixtureUsers } };

  async function cleanup(): Promise<void> {
    await prisma.appointments.deleteMany({
      where: { OR: [{ users: fixtureUsers }, fixturePatients] },
    });
    await prisma.dental_exams.deleteMany({ where: fixturePatients });
    await prisma.patient_medical_conditions.deleteMany({
      where: fixturePatients,
    });
    await prisma.patient_medications.deleteMany({ where: fixturePatients });
    await prisma.medical_history.deleteMany({ where: fixturePatients });
    await prisma.patients.deleteMany({ where: { users: fixtureUsers } });
    await prisma.treatments.deleteMany({ where: { code: TREATMENT_CODE } });
    await prisma.treatment_categories.deleteMany({
      where: { code: CATEGORY_CODE },
    });
    await prisma.users.deleteMany({ where: fixtureUsers });
  }

  async function createUser(
    key: string,
    role: 'patient' | 'odontologist',
  ): Promise<FixtureUser> {
    const authUserId = randomUUID();
    const user = await prisma.users.create({
      data: {
        auth_user_id: authUserId,
        email: `${key}${DOMAIN}`,
        role,
        display_name: role === 'odontologist' ? 'Dra. E2E' : null,
      },
    });
    verifier.register(`token-briefs-${key}`, authUserId);
    return { id: user.id, authUserId, token: `token-briefs-${key}` };
  }

  async function createPatient(key: string): Promise<FixturePatient> {
    const user = await createUser(key, 'patient');
    const patient = await prisma.patients.create({
      data: { user_id: user.id, first_name: key, last_name_paternal: 'E2E' },
    });
    return { ...user, patientId: patient.id };
  }

  function appointment(
    patientId: string,
    at: Date,
    status: string,
    treatmentId: string | null = null,
  ) {
    return {
      patient_id: patientId,
      doctor_id: doctor.id,
      appointment_datetime: at,
      status,
      source: 'doctor',
      treatment_id: treatmentId,
    };
  }

  const getBriefs = (query: string, token: string = doctor.token) =>
    request(app.getHttpServer())
      .get(`/patients/briefs${query}`)
      .set('Authorization', `Bearer ${token}`);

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
    doctor = await createUser('doctor', 'odontologist');
    complete = await createPatient('completo');
    empty = await createPatient('sin-nada');
    onlyVisit = await createPatient('solo-visita');
    pregnant = await createPatient('embarazada');
    deleted = await createPatient('eliminado');
    await prisma.patients.update({
      where: { id: deleted.patientId },
      data: { deleted_at: new Date(), deleted_by: doctor.id },
    });

    const category = await prisma.treatment_categories.create({
      data: {
        code: CATEGORY_CODE,
        name: 'Categoría E2E briefs',
        display_order: 999,
        color: '#000000',
      },
    });
    const treatment = await prisma.treatments.create({
      data: {
        code: TREATMENT_CODE,
        name: TREATMENT_NAME,
        base_price: 100,
        category_id: category.id,
      },
    });

    // El catálogo de condiciones lo cargan las migraciones.
    const catalog = await prisma.medical_conditions.findMany({
      where: { code: { in: CONDITION_CODES } },
      orderBy: { display_order: 'asc' },
    });
    conditionNames = catalog.map((c) => c.name);
    const idByCode = new Map(catalog.map((c) => [c.code, c.id]));
    await prisma.medical_history.create({
      data: {
        patient_id: complete.patientId,
        other_diseases: 'Gastritis',
        anesthesia_reactions: true,
      },
    });
    await prisma.patient_medical_conditions.createMany({
      data: CONDITION_CODES.map((code) => ({
        patient_id: complete.patientId,
        medical_condition_id: idByCode.get(code)!,
      })),
    });
    // Antecedentes con FUM de hace 10 semanas (primer trimestre) y medicamentos.
    await prisma.medical_history.create({
      data: {
        patient_id: pregnant.patientId,
        anesthesia_reactions: false,
        gestation_lmp_date: new Date(todayStart.getTime() - 70 * DAY_MS),
      },
    });
    await prisma.patient_medications.createMany({
      data: MEDICATIONS.map((drugName, i) => ({
        patient_id: pregnant.patientId,
        drug_name: drugName,
        created_at: new Date(todayStart.getTime() - (10 - i) * DAY_MS),
      })),
    });

    await prisma.dental_exams.createMany({
      data: [
        {
          patient_id: complete.patientId,
          version: 1,
          kind: 'diagnosis',
          recorded_by: doctor.id,
        },
        {
          patient_id: complete.patientId,
          version: 2,
          kind: 'correction',
          recorded_by: doctor.id,
        },
      ],
    });

    await prisma.appointments.createMany({
      data: [
        // Una visita más vieja: no es la última.
        appointment(
          complete.patientId,
          new Date(todayStart.getTime() - 10 * DAY_MS),
          'attended',
        ),
        // La última visita.
        appointment(complete.patientId, lastVisitAt, 'confirmed', treatment.id),
        // Más recientes, pero no son visitas.
        appointment(
          complete.patientId,
          new Date(todayStart.getTime() - 2 * HOUR_MS),
          'no_show',
        ),
        appointment(
          complete.patientId,
          new Date(todayStart.getTime() - HOUR_MS),
          'cancelled',
        ),
        // La de hoy (aunque ya haya pasado) y las futuras tampoco cuentan.
        appointment(complete.patientId, todayStart, 'confirmed'),
        appointment(
          complete.patientId,
          new Date(todayStart.getTime() + 3 * DAY_MS),
          'confirmed',
        ),
        // Otro paciente con su propia visita, sin tratamiento elegido.
        appointment(onlyVisit.patientId, onlyVisitAt, 'attended'),
      ],
    });
  }, 60000);

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('devuelve el resumen de cada ficha pedida, en el orden pedido', async () => {
    const res = await getBriefs(
      `?ids=${complete.patientId},${empty.patientId},${onlyVisit.patientId},${pregnant.patientId}`,
    ).expect(200);

    expect(conditionNames).toHaveLength(CONDITION_CODES.length);
    expect(res.body as BriefBody[]).toEqual([
      {
        patientId: complete.patientId,
        hasMedicalHistory: true,
        conditions: conditionNames,
        otherDiseases: 'Gastritis',
        anesthesiaReactions: true,
        medications: [],
        pregnant: false,
        dentalExamsCount: 2,
        lastVisit: {
          date: lastVisitAt.toISOString(),
          treatmentName: TREATMENT_NAME,
        },
      },
      {
        patientId: empty.patientId,
        hasMedicalHistory: false,
        conditions: [],
        otherDiseases: null,
        anesthesiaReactions: null,
        medications: [],
        pregnant: false,
        dentalExamsCount: 0,
        lastVisit: null,
      },
      {
        patientId: onlyVisit.patientId,
        hasMedicalHistory: false,
        conditions: [],
        otherDiseases: null,
        anesthesiaReactions: null,
        medications: [],
        pregnant: false,
        dentalExamsCount: 0,
        lastVisit: { date: onlyVisitAt.toISOString(), treatmentName: null },
      },
      {
        patientId: pregnant.patientId,
        hasMedicalHistory: true,
        conditions: [],
        otherDiseases: null,
        anesthesiaReactions: false,
        medications: MEDICATIONS,
        pregnant: true,
        dentalExamsCount: 0,
        lastVisit: null,
      },
    ]);
  });

  it('omite los ids desconocidos, las fichas eliminadas y los repetidos', async () => {
    const res = await getBriefs(
      `?ids=${randomUUID()},${empty.patientId},${deleted.patientId},${empty.patientId}`,
    ).expect(200);

    expect((res.body as BriefBody[]).map((b) => b.patientId)).toEqual([
      empty.patientId,
    ]);
  });

  it('si ninguna ficha existe responde una lista vacía', async () => {
    const res = await getBriefs(`?ids=${randomUUID()}`).expect(200);

    expect(res.body).toEqual([]);
  });

  it('acepta los ids en mayúsculas', async () => {
    const res = await getBriefs(
      `?ids=${complete.patientId.toUpperCase()}`,
    ).expect(200);

    expect((res.body as BriefBody[]).map((b) => b.patientId)).toEqual([
      complete.patientId,
    ]);
  });

  it.each([
    ['sin ids', ''],
    ['ids vacío', '?ids='],
    ['un id mal formado', '?ids=no-es-un-uuid'],
    ['un id válido junto a uno mal formado', '?ids=ID,abc'],
    ['una coma de más', '?ids=ID,'],
    ['el parámetro repetido', '?ids=ID&ids=ID'],
    ['un parámetro que no existe', '?ids=ID&otro=1'],
  ])('responde 400 con %s', async (_, query) => {
    await getBriefs(query.replaceAll('ID', empty.patientId)).expect(400);
  });

  it('responde 400 con más de 50 ids', async () => {
    const ids = Array.from({ length: 51 }, () => randomUUID());

    await getBriefs(`?ids=${ids.join(',')}`).expect(400);
  });

  it('acepta 50 ids', async () => {
    const ids = Array.from({ length: 49 }, () => randomUUID());

    const res = await getBriefs(
      `?ids=${[...ids, empty.patientId].join(',')}`,
    ).expect(200);

    expect(res.body).toHaveLength(1);
  });

  it('un paciente recibe 403', async () => {
    await getBriefs(`?ids=${complete.patientId}`, complete.token).expect(403);
  });

  it('sin sesión recibe 401', async () => {
    await request(app.getHttpServer())
      .get(`/patients/briefs?ids=${complete.patientId}`)
      .expect(401);
  });
});
