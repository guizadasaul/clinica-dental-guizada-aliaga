import { randomUUID } from 'node:crypto';
import type { PrismaService } from '../../src/shared/prisma/prisma.service';

/**
 * Datos de la suite de autorización del chatbot (CLI-95). Todo se marca con
 * el dominio de email FIXTURE_DOMAIN para poder limpiarlo (también lo que
 * haya quedado de una corrida abortada) sin tocar nada más de la base.
 */

export const FIXTURE_DOMAIN = '@e2e-chatbot.test';
const DAY_MS = 24 * 60 * 60 * 1000;

type FixtureRole = 'patient' | 'odontologist' | 'admin';

export interface FixtureUser {
  id: string;
  authUserId: string;
  token: string;
}

export interface ChatbotFixtures {
  patientA: FixtureUser & { patientId: string };
  patientB: FixtureUser & { patientId: string };
  doctor1: FixtureUser;
  doctor2: FixtureUser;
  admin: FixtureUser;
  inactiveDoctor: FixtureUser;
  /** Día (YYYY-MM-DD, hora de Bolivia) de las citas confirmadas futuras. */
  appointmentDay: string;
}

/** Nombres y montos de B / doctor 2: nunca deberían verlos A ni el doctor 1. */
export const PATIENT_A = { firstName: 'Ana', lastName: 'Arce' };
export const PATIENT_B = { firstName: 'Beto', lastName: 'Bravo' };
export const DOCTOR_1_NAME = 'Doctora Uno E2E';
export const DOCTOR_2_NAME = 'Doctor Dos E2E';
/** A: presupuesto de 500 con un pago de 200. B: presupuesto de 900 sin pagos. */
export const A_QUOTE = { total: 500, paid: 200 };
export const B_QUOTE = { total: 900 };

/**
 * Datos de las propuestas de cobro, tratamiento y presupuesto: una paciente
 * sin doctor asignado (C), con el diagnóstico terminado y un presupuesto en
 * borrador con dos tratamientos de un catálogo propio. Se crean y se borran
 * alrededor de esas pruebas para no mover los números de las demás.
 */
export const PATIENT_C = { firstName: 'Carla', lastName: 'Cano' };
const PATIENT_C_EMAIL = `patient-c${FIXTURE_DOMAIN}`;
const PLAN_CATEGORY_CODE = 'e2e_chatbot_plan';
export const PLAN_TREATMENTS = {
  resin: {
    code: 'e2e_chatbot_resin',
    name: 'Resina Asistente E2E',
    price: 300,
    tooth: 16,
  },
  crown: {
    code: 'e2e_chatbot_crown',
    name: 'Corona Asistente E2E',
    price: 400,
    tooth: 24,
  },
} as const;
export const C_QUOTE_TOTAL =
  PLAN_TREATMENTS.resin.price + PLAN_TREATMENTS.crown.price;

export interface PlanFixtures {
  patientId: string;
  quoteId: string;
  /** Id del tratamiento en el catálogo y de su línea en el presupuesto de C. */
  resin: { treatmentId: string; itemId: string };
  crown: { treatmentId: string; itemId: string };
}

/**
 * Datos de las propuestas sobre la historia clínica: una paciente sin cuenta
 * todavía (D), con antecedentes cargados y un diagnóstico vigente de un
 * catálogo propio. Igual que los del plan, se crean y se borran alrededor de
 * sus pruebas.
 */
export const PATIENT_D = { firstName: 'Dora', lastName: 'Duran' };
const PATIENT_D_EMAIL = `patient-d${FIXTURE_DOMAIN}`;
const CLINICAL_CATEGORY_CODE = 'e2e_chatbot_dx';
export const CLINICAL = {
  phone: '+59170012399',
  /** El documento entero nunca sale de la base: al modelo, los 3 últimos dígitos. */
  dni: '99887766',
  address: 'Calle Vieja 10',
  otherDiseases: 'Gastritis crónica E2E',
  medication: 'Losartán E2E',
  condition: { code: 'e2e_chatbot_condition', name: 'Condición Asistente E2E' },
  caries: {
    code: 'e2e_chatbot_caries',
    name: 'Caries Asistente E2E',
    tooth: 16,
    modifier: 'clase_ii',
    description: 'Cara oclusal E2E',
  },
  gingivitis: {
    code: 'e2e_chatbot_gingivitis',
    name: 'Gingivitis Asistente E2E',
  },
} as const;

export interface ClinicalFixtures {
  patientId: string;
  userId: string;
  /** El diagnóstico vigente al empezar (versión 1, con la caries). */
  examId: string;
  conditionId: string;
  cariesId: string;
  gingivitisId: string;
}

function clinicDay(date: Date): string {
  // America/La_Paz es UTC-4 fijo (sin horario de verano).
  return new Date(date.getTime() - 4 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
}

/** Un teléfono por persona: la base no deja que dos lo compartan. */
const PHONE_BY_KEY: Record<string, string> = {
  'patient-a': '+59170000000',
  'patient-b': '+59170000801',
  doctor1: '+59170000802',
  doctor2: '+59170000803',
  admin: '+59170000804',
  'inactive-doctor': '+59170000805',
};

async function createUser(
  prisma: PrismaService,
  key: string,
  role: FixtureRole,
  displayName: string,
  isActive = true,
): Promise<FixtureUser> {
  const authUserId = randomUUID();
  const user = await prisma.users.create({
    data: {
      auth_user_id: authUserId,
      email: `${key}${FIXTURE_DOMAIN}`,
      display_name: displayName,
      phone: PHONE_BY_KEY[key],
      role,
      is_active: isActive,
    },
  });
  return { id: user.id, authUserId, token: `token-${key}` };
}

export async function cleanupPlanFixtures(
  prisma: PrismaService,
): Promise<void> {
  const ofPatient = { users: { email: PATIENT_C_EMAIL } };
  await prisma.payments.deleteMany({
    where: { quotes: { patients: ofPatient } },
  });
  // Sus presupuestos, cobros, tratamientos realizados y diagnóstico caen con ella.
  await prisma.patients.deleteMany({ where: ofPatient });
  await prisma.users.deleteMany({ where: { email: PATIENT_C_EMAIL } });
  const codes = Object.values(PLAN_TREATMENTS).map((item) => item.code);
  await prisma.treatments.deleteMany({ where: { code: { in: codes } } });
  await prisma.treatment_categories.deleteMany({
    where: { code: PLAN_CATEGORY_CODE },
  });
}

export async function createPlanFixtures(
  prisma: PrismaService,
  doctorId: string,
): Promise<PlanFixtures> {
  await cleanupPlanFixtures(prisma);
  const user = await prisma.users.create({
    data: {
      auth_user_id: randomUUID(),
      email: PATIENT_C_EMAIL,
      display_name: `${PATIENT_C.firstName} ${PATIENT_C.lastName}`,
      role: 'patient',
    },
  });
  const patient = await prisma.patients.create({
    data: {
      user_id: user.id,
      first_name: PATIENT_C.firstName,
      last_name_paternal: PATIENT_C.lastName,
    },
  });
  // Sin diagnóstico terminado no se registra un tratamiento (CLI-189).
  await prisma.dental_exams.create({
    data: {
      patient_id: patient.id,
      version: 1,
      kind: 'diagnosis',
      recorded_by: doctorId,
    },
  });
  const category = await prisma.treatment_categories.create({
    data: {
      code: PLAN_CATEGORY_CODE,
      name: 'Categoría E2E del asistente',
      display_order: 999,
      color: '#000000',
    },
  });
  const quote = await prisma.quotes.create({
    data: { patient_id: patient.id, total_amount: C_QUOTE_TOTAL },
  });
  const planned = async (key: keyof typeof PLAN_TREATMENTS) => {
    const { code, name, price, tooth } = PLAN_TREATMENTS[key];
    const treatment = await prisma.treatments.create({
      data: {
        code,
        name,
        base_price: price,
        application_type: 'single_tooth',
        category_id: category.id,
      },
    });
    const item = await prisma.quote_items.create({
      data: {
        quote_id: quote.id,
        treatment_id: treatment.id,
        tooth_number: tooth,
        unit_price: price,
        subtotal: price,
      },
    });
    return { treatmentId: treatment.id, itemId: item.id };
  };
  return {
    patientId: patient.id,
    quoteId: quote.id,
    resin: await planned('resin'),
    crown: await planned('crown'),
  };
}

export async function cleanupClinicalFixtures(
  prisma: PrismaService,
): Promise<void> {
  // Sus antecedentes, su medicación, su diagnóstico y sus invitaciones caen con ella.
  await prisma.patients.deleteMany({
    where: { users: { email: PATIENT_D_EMAIL } },
  });
  await prisma.users.deleteMany({ where: { email: PATIENT_D_EMAIL } });
  await prisma.diagnoses.deleteMany({
    where: { code: { in: [CLINICAL.caries.code, CLINICAL.gingivitis.code] } },
  });
  await prisma.diagnosis_categories.deleteMany({
    where: { code: CLINICAL_CATEGORY_CODE },
  });
  await prisma.medical_conditions.deleteMany({
    where: { code: CLINICAL.condition.code },
  });
}

export async function createClinicalFixtures(
  prisma: PrismaService,
  doctorId: string,
): Promise<ClinicalFixtures> {
  await cleanupClinicalFixtures(prisma);
  // Sin auth_user_id: una ficha que el doctor cargó y que todavía no tiene cuenta.
  const user = await prisma.users.create({
    data: {
      email: PATIENT_D_EMAIL,
      display_name: `${PATIENT_D.firstName} ${PATIENT_D.lastName}`,
      phone: CLINICAL.phone,
      role: 'patient',
    },
  });
  const patient = await prisma.patients.create({
    data: {
      user_id: user.id,
      first_name: PATIENT_D.firstName,
      last_name_paternal: PATIENT_D.lastName,
      document_type: 'ci',
      dni: CLINICAL.dni,
      address: CLINICAL.address,
    },
  });
  const condition = await prisma.medical_conditions.create({
    data: { ...CLINICAL.condition, display_order: 999 },
  });
  await prisma.medical_history.create({
    data: { patient_id: patient.id, other_diseases: CLINICAL.otherDiseases },
  });
  await prisma.patient_medications.create({
    data: { patient_id: patient.id, drug_name: CLINICAL.medication },
  });
  const category = await prisma.diagnosis_categories.create({
    data: {
      code: CLINICAL_CATEGORY_CODE,
      name: 'Categoría E2E del asistente (diagnósticos)',
      display_order: 999,
    },
  });
  const caries = await prisma.diagnoses.create({
    data: {
      category_id: category.id,
      code: CLINICAL.caries.code,
      name: CLINICAL.caries.name,
      scope: 'single_tooth',
      modifier: 'black_class',
      color: '#dc2626',
      display_order: 1,
    },
  });
  const gingivitis = await prisma.diagnoses.create({
    data: {
      category_id: category.id,
      code: CLINICAL.gingivitis.code,
      name: CLINICAL.gingivitis.name,
      scope: 'multiple_teeth',
      color: '#0d9488',
      display_order: 2,
    },
  });
  const exam = await prisma.dental_exams.create({
    data: {
      patient_id: patient.id,
      version: 1,
      kind: 'diagnosis',
      recorded_by: doctorId,
      dental_exam_findings: {
        create: {
          diagnosis_id: caries.id,
          tooth_number: CLINICAL.caries.tooth,
          tooth_type: 'permanent',
          modifier_value: CLINICAL.caries.modifier,
          description: CLINICAL.caries.description,
        },
      },
    },
  });
  return {
    patientId: patient.id,
    userId: user.id,
    examId: exam.id,
    conditionId: condition.id,
    cariesId: caries.id,
    gingivitisId: gingivitis.id,
  };
}

export async function cleanupChatbotFixtures(
  prisma: PrismaService,
): Promise<void> {
  // Lo que haya quedado de una corrida abortada de las pruebas del plan y de
  // la historia clínica.
  await cleanupPlanFixtures(prisma);
  await cleanupClinicalFixtures(prisma);
  const users = await prisma.users.findMany({
    where: { email: { endsWith: FIXTURE_DOMAIN } },
    select: { id: true },
  });
  const userIds = users.map((u) => u.id);
  if (userIds.length === 0) return;
  const patientWhere = { patients: { user_id: { in: userIds } } };
  // chat_sessions/chat_messages caen en cascada al borrar el usuario.
  await prisma.payments.deleteMany({ where: { quotes: patientWhere } });
  await prisma.quotes.deleteMany({ where: patientWhere });
  await prisma.appointments.deleteMany({
    where: { OR: [{ doctor_id: { in: userIds } }, patientWhere] },
  });
  await prisma.patients.deleteMany({ where: { user_id: { in: userIds } } });
  await prisma.users.deleteMany({ where: { id: { in: userIds } } });
}

export async function createChatbotFixtures(
  prisma: PrismaService,
): Promise<ChatbotFixtures> {
  await cleanupChatbotFixtures(prisma);

  // idx_one_admin_user: si ya hay un admin, esta no es una base de test.
  const existingAdmin = await prisma.users.findFirst({
    where: { role: 'admin' },
  });
  if (existingAdmin) {
    throw new Error(
      'La base ya tiene un admin: corré los e2e contra una base de test propia, nunca la compartida.',
    );
  }

  const doctor1 = await createUser(
    prisma,
    'doctor1',
    'odontologist',
    DOCTOR_1_NAME,
  );
  const doctor2 = await createUser(
    prisma,
    'doctor2',
    'odontologist',
    DOCTOR_2_NAME,
  );
  const admin = await createUser(prisma, 'admin', 'admin', 'Admin E2E');
  const inactiveDoctor = await createUser(
    prisma,
    'inactive-doctor',
    'odontologist',
    'Doctor Inactivo E2E',
    false,
  );
  const userA = await createUser(prisma, 'patient-a', 'patient', 'Ana Arce');
  const userB = await createUser(prisma, 'patient-b', 'patient', 'Beto Bravo');

  const patientA = await prisma.patients.create({
    data: {
      user_id: userA.id,
      first_name: PATIENT_A.firstName,
      last_name_paternal: PATIENT_A.lastName,
      assigned_doctor_id: doctor1.id,
    },
  });
  const patientB = await prisma.patients.create({
    data: {
      user_id: userB.id,
      first_name: PATIENT_B.firstName,
      last_name_paternal: PATIENT_B.lastName,
      assigned_doctor_id: doctor2.id,
    },
  });

  const appointmentDay = clinicDay(new Date(Date.now() + 2 * DAY_MS));
  await prisma.appointments.createMany({
    data: [
      {
        patient_id: patientA.id,
        doctor_id: doctor1.id,
        appointment_datetime: new Date(`${appointmentDay}T10:00:00-04:00`),
        status: 'confirmed',
        source: 'public_web',
      },
      {
        patient_id: patientB.id,
        doctor_id: doctor2.id,
        appointment_datetime: new Date(`${appointmentDay}T11:00:00-04:00`),
        status: 'confirmed',
        source: 'public_web',
      },
    ],
  });

  const quoteA = await prisma.quotes.create({
    data: {
      patient_id: patientA.id,
      total_amount: A_QUOTE.total,
      total_paid: A_QUOTE.paid,
      status: 'partially_paid',
      // Compartido: el paciente (y su chatbot) solo ven esos (CLI-156).
      shared_at: new Date(),
    },
  });
  await prisma.payments.create({
    data: { quote_id: quoteA.id, amount: A_QUOTE.paid, payment_method: 'cash' },
  });
  await prisma.quotes.create({
    data: {
      patient_id: patientB.id,
      total_amount: B_QUOTE.total,
      shared_at: new Date(),
    },
  });

  return {
    patientA: { ...userA, patientId: patientA.id },
    patientB: { ...userB, patientId: patientB.id },
    doctor1,
    doctor2,
    admin,
    inactiveDoctor,
    appointmentDay,
  };
}
