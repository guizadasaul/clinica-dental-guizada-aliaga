import { Prisma } from '@prisma/client';
import { PrismaPatientsRepository } from './prisma-patients.repository';
import { PatientMapper } from './patient.mapper';
import { OdontogramEntryMapper } from './odontogram-entry.mapper';
import { ToothProcedureMapper } from './tooth-procedure.mapper';
import { DentalExamMapper } from './dental-exam.mapper';
import type { OdontogramEntryData } from '../../domain/PatientRepository';

// Regresión CLI-39: antes de este cambio, createOdontogramEntries hacía
// `deleteMany({ where: { patient_id } })` sin acotar por treatment_id, así
// que reguardar el odontograma del wizard borraba también las entries
// generadas por createToothProcedure (CLI-15). El fix acota el DELETE a
// `treatment_id: null` y corre todo dentro de una transacción.

function makeMockTx() {
  return {
    odontogram_entries: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    medical_history: {
      upsert: jest.fn().mockResolvedValue({}),
      findUniqueOrThrow: jest.fn().mockResolvedValue(fakeMedicalHistoryRow()),
    },
    patient_medical_conditions: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    patient_medications: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    application_groups: {
      create: jest.fn(),
    },
    tooth_procedures: {
      create: jest.fn(),
    },
  };
}

function makeMockPrismaService(mockTx: ReturnType<typeof makeMockTx>) {
  return {
    transaction: jest.fn((fn: (tx: unknown) => unknown) => fn(mockTx)),
    clinical_exams: {
      upsert: jest.fn(),
    },
    medical_history: {
      findUnique: jest.fn(),
    },
    patient_medical_conditions: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    patient_medications: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

function fakeMedicalHistoryRow() {
  return {
    id: 'mh-1',
    patient_id: 'patient-1',
    other_diseases: null,
    gestation_lmp_date: null,
    anesthesia_reactions: null,
    updated_at: new Date('2026-09-15'),
  };
}

const entry: OdontogramEntryData = {
  toothNumber: 11,
  toothCondition: 'sano',
  diagnosisDescription: 'Diente sano',
};

describe('PrismaPatientsRepository.createOdontogramEntries', () => {
  it('borra únicamente las entries del chart (treatment_id: null), nunca las de tratamientos', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createOdontogramEntries('patient-1', [entry]);

    expect(mockTx.odontogram_entries.deleteMany).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1', treatment_id: null },
    });
  });

  it('nunca borra sin acotar por treatment_id', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createOdontogramEntries('patient-1', [entry]);

    const [[{ where }]] = mockTx.odontogram_entries.deleteMany.mock.calls as [
      [{ where: Record<string, unknown> }],
    ];
    expect(where).toHaveProperty('treatment_id', null);
  });

  it('corre el delete + insert dentro de una transacción', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createOdontogramEntries('patient-1', [entry]);

    expect(mockPrisma.transaction).toHaveBeenCalledTimes(1);
    expect(mockTx.odontogram_entries.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          patient_id: 'patient-1',
          tooth_number: 11,
          diagnosis_description: 'Diente sano',
          treatment_id: null,
        }),
      ],
    });
  });

  it('no llama a createMany si entries viene vacío, pero igual borra y devuelve lo que queda', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createOdontogramEntries('patient-1', []);

    expect(mockTx.odontogram_entries.deleteMany).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1', treatment_id: null },
    });
    expect(mockTx.odontogram_entries.createMany).not.toHaveBeenCalled();
  });
});

describe('PrismaPatientsRepository.createClinicalExam', () => {
  it('hace upsert sobre (patient_id, exam_date) en vez de un create plano', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    mockPrisma.clinical_exams.upsert.mockResolvedValue({
      id: 'exam-1',
      patient_id: 'patient-1',
      tartar: false,
      saburra: false,
      bacterial_plaque: false,
      halitosis: false,
      occlusion: null,
      exam_date: new Date('2026-08-23'),
      created_at: new Date('2026-08-23'),
    });
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createClinicalExam('patient-1', { tartar: true });

    expect(mockPrisma.clinical_exams.upsert).toHaveBeenCalledTimes(1);
    const [{ where }] = mockPrisma.clinical_exams.upsert.mock.calls[0] as [
      { where: { patient_id_exam_date: unknown } },
    ];
    expect(where).toHaveProperty('patient_id_exam_date');
    const key = where.patient_id_exam_date as {
      patient_id: string;
      exam_date: Date;
    };
    expect(key.patient_id).toBe('patient-1');
    expect(key.exam_date).toBeInstanceOf(Date);
  });
});

// CLI-50: upsertMedicalHistory reemplaza el conjunto completo de condiciones
// y medicación en cada guardado (igual semántica que los 10 booleanos que
// reemplaza) — se borra y se recrea dentro de la misma transacción.
describe('PrismaPatientsRepository.upsertMedicalHistory', () => {
  it('runs the upsert + condition/medication replace inside one transaction', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.upsertMedicalHistory('patient-1', {});

    expect(mockPrisma.transaction).toHaveBeenCalledTimes(1);
    expect(mockTx.medical_history.upsert).toHaveBeenCalledTimes(1);
  });

  it('deletes and recreates conditions, scoped to the patient', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.upsertMedicalHistory('patient-1', {
      conditions: [{ medicalConditionId: 'cond-1' }],
    });

    expect(mockTx.patient_medical_conditions.deleteMany).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
    });
    expect(mockTx.patient_medical_conditions.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          patient_id: 'patient-1',
          medical_condition_id: 'cond-1',
        }),
      ],
    });
  });

  it('does not call createMany for conditions/medications when neither is sent', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.upsertMedicalHistory('patient-1', {});

    expect(mockTx.patient_medical_conditions.deleteMany).toHaveBeenCalled();
    expect(mockTx.patient_medical_conditions.createMany).not.toHaveBeenCalled();
    expect(mockTx.patient_medications.deleteMany).toHaveBeenCalled();
    expect(mockTx.patient_medications.createMany).not.toHaveBeenCalled();
  });

  it('deletes and recreates medications, scoped to the patient', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.upsertMedicalHistory('patient-1', {
      medications: [{ drugName: 'Metformina', dose: '850mg' }],
    });

    expect(mockTx.patient_medications.deleteMany).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
    });
    expect(mockTx.patient_medications.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          patient_id: 'patient-1',
          drug_name: 'Metformina',
          dose: '850mg',
        }),
      ],
    });
  });
});

describe('PrismaPatientsRepository.findMedicalHistory', () => {
  it('returns null without querying conditions/medications when no history exists', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    mockPrisma.medical_history.findUnique.mockResolvedValue(null);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    const result = await repo.findMedicalHistory('patient-1');

    expect(result).toBeNull();
    expect(
      mockPrisma.patient_medical_conditions.findMany,
    ).not.toHaveBeenCalled();
  });

  it('combines the three separate queries into one record', async () => {
    const mockTx = makeMockTx();
    const mockPrisma = makeMockPrismaService(mockTx);
    mockPrisma.medical_history.findUnique.mockResolvedValue(
      fakeMedicalHistoryRow(),
    );
    mockPrisma.patient_medical_conditions.findMany.mockResolvedValue([
      {
        id: 'pmc-1',
        patient_id: 'patient-1',
        medical_condition_id: 'cond-1',
        diagnosed_at: null,
        notes: null,
        created_at: new Date(),
        medical_conditions: {
          id: 'cond-1',
          code: 'diabetes',
          name: 'Diabetes',
          display_order: 0,
          is_active: true,
        },
      },
    ]);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    const result = await repo.findMedicalHistory('patient-1');

    expect(result?.conditions).toEqual([
      { code: 'diabetes', name: 'Diabetes', notes: null },
    ]);
  });
});

// CLI-53: mismo criterio que PrismaQuotesRepository.addItemGroup — el precio
// vive una sola vez en application_groups, las filas de tooth_procedures no
// tienen precio propio.
describe('PrismaPatientsRepository.createToothProcedureGroup', () => {
  it('creates the application_groups row first, then one tooth_procedures row per tooth pointing at it, without price on the rows', async () => {
    const mockTx = makeMockTx();
    mockTx.application_groups.create.mockResolvedValue({ id: 'group-1' });
    mockTx.tooth_procedures.create.mockResolvedValue({
      id: 'proc-1',
      application_groups: { id: 'group-1', unit_price: 1700 },
      tooth_procedure_surfaces: [],
      treatments: {
        application_type: 'multiple_teeth',
        treatment_categories: {
          code: 'periodoncia',
          name: 'Periodoncia',
          color: '#0f766e',
        },
      },
    });
    const mockPrisma = makeMockPrismaService(mockTx);
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.createToothProcedureGroup('patient-1', {
      treatmentId: 'treatment-1',
      teeth: [
        { toothNumber: 16, surfaceCodes: ['occlusal'] },
        { toothNumber: 17 },
      ],
      priceCharged: 1700,
      performedBy: 'doctor-1',
    });

    expect(mockTx.application_groups.create).toHaveBeenCalledWith({
      data: {
        treatment_id: 'treatment-1',
        unit_price: 1700,
        subtotal: 1700,
        currency: 'BOB',
      },
    });
    expect(mockTx.tooth_procedures.create).toHaveBeenCalledTimes(2);
    const firstCallArgs = mockTx.tooth_procedures.create.mock.calls[0] as [
      { data: Record<string, unknown> },
    ];
    expect(firstCallArgs[0].data).toEqual(
      expect.objectContaining({
        patient_id: 'patient-1',
        tooth_number: 16,
        application_group_id: 'group-1',
        treatment_id: 'treatment-1',
        tooth_procedure_surfaces: {
          create: [{ tooth_surfaces: { connect: { code: 'occlusal' } } }],
        },
        performed_by: 'doctor-1',
      }),
    );
    // A diferencia del viejo esquema, ninguna llamada a tooth_procedures.create
    // incluye price_charged — el precio vive solo en application_groups.
    expect(firstCallArgs[0].data).not.toHaveProperty('price_charged');
  });
});

describe('PrismaPatientsRepository.findWithUserByPatientId', () => {
  it('busca la cuenta activa dueña de esa ficha, sin fichas dadas de baja', async () => {
    const mockPrisma = {
      users: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await expect(repo.findWithUserByPatientId('patient-1')).resolves.toBeNull();
    expect(mockPrisma.users.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: 'patient',
          is_active: true,
          patients: { id: 'patient-1', deleted_at: null },
        },
      }),
    );
  });

  it('mapea la fila igual que la lista', async () => {
    const now = new Date();
    const mockPrisma = {
      users: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'user-1',
          auth_user_id: 'auth-1',
          email: 'ana@example.com',
          phone: '+59170000000',
          display_name: 'Ana',
          created_at: now,
          patients: null,
        }),
      },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    const found = await repo.findWithUserByPatientId('patient-1');

    expect(found).toMatchObject({
      userId: 'user-1',
      email: 'ana@example.com',
      hasAccount: true,
      dentalExamsCount: 0,
    });
  });
});

// CLI-58: doctorId es un filtro de conveniencia sobre el paciente asignado,
// no de seguridad — sin él, la consulta sigue trayendo todos los pacientes.
describe('PrismaPatientsRepository.findAllWithUsers', () => {
  it('does not filter by doctor when no doctorId is given', async () => {
    const mockPrisma = {
      users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.findAllWithUsers();

    expect(mockPrisma.users.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { role: 'patient', is_active: true },
      }),
    );
  });

  it('filters by patients.assigned_doctor_id when doctorId is given', async () => {
    const mockPrisma = {
      users: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.findAllWithUsers('doctor-a');

    expect(mockPrisma.users.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          role: 'patient',
          is_active: true,
          patients: { assigned_doctor_id: 'doctor-a' },
        },
      }),
    );
  });
});

describe('PrismaPatientsRepository.create', () => {
  it('persists the given assignedDoctorId as assigned_doctor_id', async () => {
    const mockPrisma = {
      patients: {
        create: jest.fn().mockResolvedValue({
          id: 'patient-1',
          users: { phone: null },
        }),
      },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.create('user-1', {
      firstName: 'A',
      lastNamePaternal: 'B',
      birthDate: new Date(),
      assignedDoctorId: 'doctor-a',
    });

    expect(mockPrisma.patients.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assigned_doctor_id: 'doctor-a',
        }) as Record<string, unknown>,
      }),
    );
  });

  it('defaults assigned_doctor_id to null when not given (patient self-registration)', async () => {
    const mockPrisma = {
      patients: {
        create: jest.fn().mockResolvedValue({
          id: 'patient-1',
          users: { phone: null },
        }),
      },
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.create('user-1', {
      firstName: 'A',
      lastNamePaternal: 'B',
      birthDate: new Date(),
    });

    expect(mockPrisma.patients.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          assigned_doctor_id: null,
        }) as Record<string, unknown>,
      }),
    );
  });
});

// CLI-171: paciente que llega sin reserva previa — usuario placeholder + ficha, atómico.
describe('PrismaPatientsRepository.createWithPlaceholderUser', () => {
  function setup(patientCreate: jest.Mock = jest.fn()) {
    const tx = {
      users: { create: jest.fn().mockResolvedValue({ id: 'new-user' }) },
      patients: {
        create: patientCreate.mockResolvedValue({
          id: 'patient-1',
          users: { phone: '71234567' },
        }),
      },
    };
    const prisma = {
      transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    return { tx, prisma, repo: new PrismaPatientsRepository(prisma as never) };
  }

  const DATA = {
    firstName: 'Ana',
    lastNamePaternal: 'Arce',
    birthDate: new Date('1990-01-01'),
    assignedDoctorId: 'doctor-1',
  };

  it('crea el usuario sin cuenta ni email y la ficha con ese usuario, en una transacción', async () => {
    const { tx, prisma, repo } = setup();

    await repo.createWithPlaceholderUser(
      { displayName: 'Ana Arce', phone: '71234567' },
      DATA,
    );

    expect(prisma.transaction).toHaveBeenCalledTimes(1);
    expect(tx.users.create).toHaveBeenCalledWith({
      data: {
        auth_user_id: null,
        email: null,
        display_name: 'Ana Arce',
        phone: '+59171234567',
        role: 'patient',
      },
    });
    expect(tx.patients.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          user_id: 'new-user',
          first_name: 'Ana',
          assigned_doctor_id: 'doctor-1',
        }) as Record<string, unknown>,
      }),
    );
  });

  it('si falla la ficha dentro de la transacción, el error sube (Prisma revierte también el usuario)', async () => {
    const { tx, repo } = setup(
      jest.fn().mockRejectedValue(new Error('Unique constraint failed')),
    );
    tx.patients.create.mockRejectedValue(new Error('Unique constraint failed'));

    await expect(
      repo.createWithPlaceholderUser({ displayName: 'Ana', phone: null }, DATA),
    ).rejects.toThrow('Unique constraint failed');
  });
});

describe('PrismaPatientsRepository.findFieldOptions (CLI-178)', () => {
  it('devuelve los valores usados de cada campo, el más usado primero y sin vacíos', async () => {
    const groupBy = jest.fn(({ by }: { by: string[] }) => {
      const column = by[0];
      const rows: Record<string, { value: string | null; n: number }[]> = {
        birth_place: [
          { value: 'Oruro', n: 1 },
          { value: 'Cochabamba', n: 3 },
          { value: 'La Paz', n: 1 },
        ],
        zona: [
          { value: 'Zona Norte', n: 2 },
          { value: '  ', n: 4 },
        ],
        ciudad: [],
      };
      return Promise.resolve(
        rows[column].map((r) => ({ [column]: r.value, _count: { _all: r.n } })),
      );
    });
    const repo = new PrismaPatientsRepository({
      patients: { groupBy },
    } as never);

    await expect(repo.findFieldOptions()).resolves.toEqual({
      birthPlaces: ['Cochabamba', 'La Paz', 'Oruro'],
      zonas: ['Zona Norte'],
      ciudades: [],
    });
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['zona'],
        where: { zona: { not: null }, deleted_at: null },
      }),
    );
  });
});

describe('PrismaPatientsRepository.findByDocument', () => {
  it('busca por (tipo de documento, número) entre las fichas no eliminadas', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const repo = new PrismaPatientsRepository({
      patients: { findFirst },
    } as never);

    await expect(repo.findByDocument('ci', '1234567')).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith({
      where: { document_type: 'ci', dni: '1234567', deleted_at: null },
      include: { users: true },
    });
  });
});

// CLI-109: un examen puede ser un diagnóstico nuevo o la corrección del vigente.
describe('PrismaPatientsRepository.createDentalExam', () => {
  function setupExamTx(lastVersion: number | null) {
    const created: Record<string, unknown>[] = [];
    const tx = {
      dental_exams: {
        findFirst: jest
          .fn()
          .mockResolvedValue(
            lastVersion === null ? null : { version: lastVersion },
          ),
        create: jest.fn(({ data }: { data: Record<string, unknown> }) => {
          created.push(data);
          return Promise.resolve({
            id: 'exam-new',
            patient_id: 'patient-1',
            version: data['version'],
            kind: data['kind'],
            recorded_by: 'doctor-1',
            recorded_at: new Date('2026-09-23T12:00:00Z'),
            change_reason: null,
            notes: null,
            users: { display_name: 'Dr. Saul' },
            dental_exam_findings: [],
          });
        }),
      },
    };
    const prisma = {
      transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    return { repo: new PrismaPatientsRepository(prisma as never), created };
  }

  it('sin kind, la primera versión del paciente es un diagnóstico', async () => {
    const { repo, created } = setupExamTx(null);

    const exam = await repo.createDentalExam('patient-1', 'doctor-1', {
      findings: [],
    });

    expect(created[0]).toMatchObject({ version: 1, kind: 'diagnosis' });
    expect(exam.kind).toBe('diagnosis');
  });

  it('sin kind, una versión posterior es una corrección', async () => {
    const { repo, created } = setupExamTx(2);

    await repo.createDentalExam('patient-1', 'doctor-1', { findings: [] });

    expect(created[0]).toMatchObject({ version: 3, kind: 'correction' });
  });

  it('respeta un kind explícito (nuevo diagnóstico sobre versiones previas)', async () => {
    const { repo, created } = setupExamTx(2);

    await repo.createDentalExam('patient-1', 'doctor-1', {
      findings: [],
      kind: 'diagnosis',
    });

    expect(created[0]).toMatchObject({ version: 3, kind: 'diagnosis' });
  });
});

// El data del UPDATE solo lleva las columnas con valor definido: undefined =
// "no tocar", así un PATCH parcial no pisa con null lo que no vino.
describe('PrismaPatientsRepository.updatePatient', () => {
  function makeRepo(update: jest.Mock) {
    const mockPrisma = { patients: { update } };
    return new PrismaPatientsRepository(mockPrisma as never);
  }

  function updateData(update: jest.Mock): Record<string, unknown> {
    const [[args]] = update.mock.calls as [[{ data: Record<string, unknown> }]];
    return args.data;
  }

  it('maps every defined field to its patients column', async () => {
    const update = jest
      .fn()
      .mockResolvedValue({ id: 'patient-1', users: { phone: null } });
    const birthDate = new Date('1990-05-01');
    const lastDentistVisit = new Date('2025-01-10');

    await makeRepo(update).updatePatient('patient-1', {
      firstName: 'Ana',
      lastNamePaternal: 'Pérez',
      lastNameMaternal: 'Rojas',
      birthDate,
      birthPlace: 'La Paz',
      sex: 'F',
      occupation: 'Ingeniera',
      address: 'Av. Siempre Viva 742',
      zona: 'Sopocachi',
      ciudad: 'La Paz',
      emergencyContactFirstName: 'Luis',
      emergencyContactLastName: 'Pérez',
      emergencyContactPhone: '+59170000000',
      emergencyContactRelationship: 'Hermano',
      consultationReason: 'Control',
      lastDentistVisit,
      lastVisitTreatment: 'Limpieza',
      familyHistory: 'Diabetes',
      documentType: 'ci',
      dni: '1234567-LP',
    });

    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'patient-1', deleted_at: null },
      }),
    );
    expect(updateData(update)).toEqual({
      first_name: 'Ana',
      last_name_paternal: 'Pérez',
      last_name_maternal: 'Rojas',
      birth_date: birthDate,
      birth_place: 'La Paz',
      sex: 'F',
      occupation: 'Ingeniera',
      address: 'Av. Siempre Viva 742',
      zona: 'Sopocachi',
      ciudad: 'La Paz',
      emergency_contact_first_name: 'Luis',
      emergency_contact_last_name: 'Pérez',
      emergency_contact_phone: '+59170000000',
      emergency_contact_relationship: 'Hermano',
      consultation_reason: 'Control',
      last_dentist_visit: lastDentistVisit,
      last_visit_treatment: 'Limpieza',
      family_history: 'Diabetes',
      document_type: 'ci',
      dni: '1234567-LP',
      updated_at: expect.any(Date) as Date,
    });
  });

  it('leaves out undefined fields and never writes the phone (it lives in users)', async () => {
    const update = jest
      .fn()
      .mockResolvedValue({ id: 'patient-1', users: { phone: null } });

    await makeRepo(update).updatePatient('patient-1', {
      firstName: 'Ana',
      phone: '+59171111111',
    });

    expect(updateData(update)).toEqual({
      first_name: 'Ana',
      updated_at: expect.any(Date) as Date,
    });
  });

  it('returns the mapped patient', async () => {
    const update = jest
      .fn()
      .mockResolvedValue({ id: 'patient-1', users: { phone: null } });

    const patient = await makeRepo(update).updatePatient('patient-1', {});

    expect(patient).toMatchObject({ id: 'patient-1' });
  });

  it('returns null when the patient does not exist (P2025)', async () => {
    const update = jest.fn().mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('Record not found', {
        code: 'P2025',
        clientVersion: 'test',
      }),
    );

    await expect(
      makeRepo(update).updatePatient('missing', { firstName: 'Ana' }),
    ).resolves.toBeNull();
  });

  it('rethrows any other error', async () => {
    const boom = new Error('connection lost');
    const update = jest.fn().mockRejectedValue(boom);

    await expect(
      makeRepo(update).updatePatient('patient-1', { firstName: 'Ana' }),
    ).rejects.toBe(boom);
  });
});

// customPrice null/undefined se guarda como null; un 0 explícito se respeta.
describe('PrismaPatientsRepository custom_price', () => {
  it('createOdontogramEntries keeps a 0 price and turns a missing one into null', async () => {
    const mockTx = makeMockTx();
    const repo = new PrismaPatientsRepository(
      makeMockPrismaService(mockTx) as never,
    );

    await repo.createOdontogramEntries('patient-1', [
      { ...entry, customPrice: 0 },
      { ...entry, toothNumber: 12 },
    ]);

    const [[args]] = mockTx.odontogram_entries.createMany.mock.calls as [
      [{ data: { custom_price: number | null }[] }],
    ];
    expect(args.data.map((row) => row.custom_price)).toEqual([0, null]);
  });

  it('appendOdontogramEntries keeps a given price and turns a missing one into null', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'entry-1' });
    const mockPrisma = {
      transaction: jest.fn((fn: (tx: unknown) => unknown) =>
        fn({ odontogram_entries: { create } }),
      ),
    };
    const repo = new PrismaPatientsRepository(mockPrisma as never);

    await repo.appendOdontogramEntries('patient-1', [
      { ...entry, customPrice: 150 },
      { ...entry, toothNumber: 12 },
    ]);

    const prices = (
      create.mock.calls as [{ data: { custom_price: number | null } }][]
    ).map(([args]) => args.data.custom_price);
    expect(prices).toEqual([150, null]);
  });
});

// Lecturas simples: cada una arma su query y delega en el mapper; si no hay
// fila devuelve null. Los mappers tienen sus propios specs con filas reales.
describe('PrismaPatientsRepository — lecturas', () => {
  const ROW = { id: 'row-1' };

  beforeEach(() => {
    jest.restoreAllMocks();
  });

  function repoWith(prisma: Record<string, unknown>) {
    return new PrismaPatientsRepository(prisma as never);
  }

  it('findAllWithUsers mapea cada usuario', async () => {
    const spy = jest
      .spyOn(PatientMapper, 'toDomainPatientWithUser')
      .mockReturnValue('mapped' as never);
    const repo = repoWith({
      users: { findMany: jest.fn().mockResolvedValue([ROW, ROW]) },
    });

    await expect(repo.findAllWithUsers()).resolves.toEqual([
      'mapped',
      'mapped',
    ]);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  describe.each([
    ['findPatientById', { id: 'patient-1', deleted_at: null }],
    ['findByUserId', { user_id: 'patient-1', deleted_at: null }],
  ] as const)('%s', (method, where) => {
    it('busca con el usuario incluido y mapea la fila', async () => {
      jest
        .spyOn(PatientMapper, 'toDomainPatient')
        .mockReturnValue('mapped' as never);
      const findUnique = jest.fn().mockResolvedValue(ROW);
      const repo = repoWith({ patients: { findUnique } });

      await expect(repo[method]('patient-1')).resolves.toBe('mapped');
      expect(findUnique).toHaveBeenCalledWith({
        where,
        include: { users: true },
      });
    });

    it('devuelve null si no existe', async () => {
      const repo = repoWith({
        patients: { findUnique: jest.fn().mockResolvedValue(null) },
      });

      await expect(repo[method]('patient-1')).resolves.toBeNull();
    });
  });

  it('findHygieneHabits mapea la fila o devuelve null', async () => {
    jest
      .spyOn(PatientMapper, 'toDomainHygieneHabits')
      .mockReturnValue('mapped' as never);
    const findUnique = jest
      .fn()
      .mockResolvedValueOnce(ROW)
      .mockResolvedValueOnce(null);
    const repo = repoWith({ hygiene_habits: { findUnique } });

    await expect(repo.findHygieneHabits('patient-1')).resolves.toBe('mapped');
    await expect(repo.findHygieneHabits('patient-1')).resolves.toBeNull();
    expect(findUnique).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
    });
  });

  it('findLatestClinicalExam trae el examen más reciente o null', async () => {
    jest
      .spyOn(PatientMapper, 'toDomainClinicalExam')
      .mockReturnValue('mapped' as never);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(ROW)
      .mockResolvedValueOnce(null);
    const repo = repoWith({ clinical_exams: { findFirst } });

    await expect(repo.findLatestClinicalExam('patient-1')).resolves.toBe(
      'mapped',
    );
    await expect(repo.findLatestClinicalExam('patient-1')).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
      orderBy: { exam_date: 'desc' },
    });
  });

  it('findFirstClinicalExam trae el examen más antiguo o null (CLI-213)', async () => {
    jest
      .spyOn(PatientMapper, 'toDomainClinicalExam')
      .mockReturnValue('mapped' as never);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(ROW)
      .mockResolvedValueOnce(null);
    const repo = repoWith({ clinical_exams: { findFirst } });

    await expect(repo.findFirstClinicalExam('patient-1')).resolves.toBe(
      'mapped',
    );
    await expect(repo.findFirstClinicalExam('patient-1')).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
      orderBy: [{ exam_date: 'asc' }, { created_at: 'asc' }],
    });
  });

  it('findOdontogramEntries trae las entries más nuevas primero', async () => {
    jest
      .spyOn(OdontogramEntryMapper, 'toDomain')
      .mockReturnValue('mapped' as never);
    const findMany = jest.fn().mockResolvedValue([ROW]);
    const repo = repoWith({ odontogram_entries: { findMany } });

    await expect(repo.findOdontogramEntries('patient-1')).resolves.toEqual([
      'mapped',
    ]);
    expect(findMany).toHaveBeenCalledWith({
      where: { patient_id: 'patient-1' },
      orderBy: { created_at: 'desc' },
    });
  });

  it('findToothProcedures trae los procedimientos más nuevos primero', async () => {
    jest
      .spyOn(ToothProcedureMapper, 'toDomain')
      .mockReturnValue('mapped' as never);
    const findMany = jest.fn().mockResolvedValue([ROW]);
    const repo = repoWith({ tooth_procedures: { findMany } });

    await expect(repo.findToothProcedures('patient-1')).resolves.toEqual([
      'mapped',
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patient_id: 'patient-1' },
        orderBy: { procedure_date: 'desc' },
      }),
    );
  });

  it('findDentalExamVersions lista las versiones de la más nueva a la más vieja', async () => {
    jest
      .spyOn(DentalExamMapper, 'toVersionSummary')
      .mockReturnValue('summary' as never);
    const findMany = jest.fn().mockResolvedValue([ROW, ROW]);
    const repo = repoWith({ dental_exams: { findMany } });

    await expect(repo.findDentalExamVersions('patient-1')).resolves.toEqual([
      'summary',
      'summary',
    ]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { patient_id: 'patient-1' },
        orderBy: { version: 'desc' },
      }),
    );
  });

  it('findCurrentDentalExam trae la última versión o null', async () => {
    jest.spyOn(DentalExamMapper, 'toDomain').mockReturnValue('exam' as never);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(ROW)
      .mockResolvedValueOnce(null);
    const repo = repoWith({ dental_exams: { findFirst } });

    await expect(repo.findCurrentDentalExam('patient-1')).resolves.toBe('exam');
    await expect(repo.findCurrentDentalExam('patient-1')).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { version: 'desc' } }),
    );
  });

  // CLI-179: con varios diagnósticos en un diente, todas las pantallas
  // tienen que pintar el mismo — el orden de los hallazgos no puede depender
  // de Postgres.
  it('pide los hallazgos en orden fijo: primero los de un diente, después por diente e id', async () => {
    jest.spyOn(DentalExamMapper, 'toDomain').mockReturnValue('exam' as never);
    const findFirst = jest.fn().mockResolvedValue(ROW);
    const repo = repoWith({ dental_exams: { findFirst } });

    await repo.findCurrentDentalExam('patient-1');

    const args = (findFirst.mock.calls as unknown[][])[0][0] as {
      include: { dental_exam_findings: { orderBy: unknown } };
    };
    expect(args.include.dental_exam_findings.orderBy).toEqual([
      { application_group_id: { sort: 'asc', nulls: 'first' } },
      { tooth_number: 'asc' },
      { id: 'asc' },
    ]);
  });

  it('findDentalExam acota el examen al paciente (no deja leer uno ajeno)', async () => {
    jest.spyOn(DentalExamMapper, 'toDomain').mockReturnValue('exam' as never);
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(ROW)
      .mockResolvedValueOnce(null);
    const repo = repoWith({ dental_exams: { findFirst } });

    await expect(repo.findDentalExam('patient-1', 'exam-1')).resolves.toBe(
      'exam',
    );
    await expect(
      repo.findDentalExam('patient-2', 'exam-1'),
    ).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'exam-1', patient_id: 'patient-1' },
      }),
    );
  });
});

describe('PrismaPatientsRepository.upsertHygieneHabits', () => {
  it('crea o actualiza con false/null por defecto en lo que no vino', async () => {
    jest
      .spyOn(PatientMapper, 'toDomainHygieneHabits')
      .mockReturnValue('mapped' as never);
    const upsert = jest.fn().mockResolvedValue({ id: 'hh-1' });
    const repo = new PrismaPatientsRepository({
      hygiene_habits: { upsert },
    } as never);

    await expect(
      repo.upsertHygieneHabits('patient-1', { usesToothbrush: true }),
    ).resolves.toBe('mapped');

    const [[args]] = upsert.mock.calls as [
      [
        {
          where: unknown;
          create: Record<string, unknown>;
          update: Record<string, unknown>;
        },
      ],
    ];
    const expected = {
      uses_toothbrush: true,
      brushing_frequency: null,
      uses_dental_floss: false,
      uses_toothpick: false,
      brushes_tongue: false,
      uses_mouthwash: false,
    };
    expect(args.where).toEqual({ patient_id: 'patient-1' });
    expect(args.create).toMatchObject({ patient_id: 'patient-1', ...expected });
    expect(args.update).toMatchObject(expected);
  });

  it('respeta los valores que vinieron', async () => {
    jest
      .spyOn(PatientMapper, 'toDomainHygieneHabits')
      .mockReturnValue('mapped' as never);
    const upsert = jest.fn().mockResolvedValue({ id: 'hh-1' });
    const repo = new PrismaPatientsRepository({
      hygiene_habits: { upsert },
    } as never);
    const data = {
      usesToothbrush: false,
      brushingFrequency: '3_veces_dia',
      usesDentalFloss: true,
      usesToothpick: true,
      brushesTongue: true,
      usesMouthwash: true,
    };

    await repo.upsertHygieneHabits('patient-1', data);

    const [[args]] = upsert.mock.calls as [
      [{ update: Record<string, unknown> }],
    ];
    expect(args.update).toMatchObject({
      uses_toothbrush: false,
      brushing_frequency: '3_veces_dia',
      uses_dental_floss: true,
      uses_toothpick: true,
      brushes_tongue: true,
      uses_mouthwash: true,
    });
  });
});

describe('PrismaPatientsRepository.createToothProcedures', () => {
  it('crea una fila por procedimiento, con superficies solo si vinieron', async () => {
    jest
      .spyOn(ToothProcedureMapper, 'toDomain')
      .mockReturnValue('mapped' as never);
    const create = jest.fn().mockResolvedValue({ id: 'proc' });
    const repo = new PrismaPatientsRepository({
      transaction: jest.fn((fn: (tx: unknown) => unknown) =>
        fn({ tooth_procedures: { create } }),
      ),
    } as never);
    const procedureDate = new Date('2026-09-20');

    const result = await repo.createToothProcedures('patient-1', [
      {
        toothNumber: 16,
        treatmentId: 'treatment-1',
        priceCharged: 200,
        quantity: 2,
        procedureDate,
        notes: 'ok',
        performedBy: 'doctor-1',
        surfaceCodes: ['occlusal', 'mesial'],
      },
      {
        toothNumber: null,
        treatmentId: 'treatment-2',
        priceCharged: 50,
        performedBy: 'doctor-1',
      },
    ]);

    expect(result).toEqual(['mapped', 'mapped']);
    const rows = (
      create.mock.calls as [{ data: Record<string, unknown> }][]
    ).map(([args]) => args.data);
    expect(rows[0]).toMatchObject({
      patient_id: 'patient-1',
      tooth_number: 16,
      quantity: 2,
      procedure_date: procedureDate,
      notes: 'ok',
      tooth_procedure_surfaces: {
        create: [
          { tooth_surfaces: { connect: { code: 'occlusal' } } },
          { tooth_surfaces: { connect: { code: 'mesial' } } },
        ],
      },
    });
    expect(rows[1]).toMatchObject({
      tooth_number: null,
      quantity: 1,
      notes: null,
      tooth_procedure_surfaces: undefined,
    });
    expect(rows[1].procedure_date).toBeInstanceOf(Date);
  });
});

// CLI-184: baja lógica.
describe('PrismaPatientsRepository — baja lógica (CLI-184)', () => {
  it('findDeletionBlockers sin ficha devuelve 0 y 0 sin consultar citas ni presupuestos', async () => {
    const appointmentsCount = jest.fn();
    const repo = new PrismaPatientsRepository({
      patients: { findUnique: jest.fn().mockResolvedValue(null) },
      appointments: { count: appointmentsCount },
    } as never);

    await expect(repo.findDeletionBlockers('user-1')).resolves.toEqual({
      futureAppointments: 0,
      balance: 0,
    });
    expect(appointmentsCount).not.toHaveBeenCalled();
  });

  it('findDeletionBlockers cuenta las citas futuras y suma lo que falta pagar', async () => {
    const appointmentsCount = jest.fn().mockResolvedValue(2);
    const quotesFindMany = jest.fn().mockResolvedValue([
      { total_amount: '300.00', total_paid: '100.50' },
      { total_amount: '50.00', total_paid: '80.00' },
    ]);
    const repo = new PrismaPatientsRepository({
      patients: { findUnique: jest.fn().mockResolvedValue({ id: 'p1' }) },
      appointments: { count: appointmentsCount },
      quotes: { findMany: quotesFindMany },
    } as never);

    await expect(repo.findDeletionBlockers('user-1')).resolves.toEqual({
      futureAppointments: 2,
      balance: 199.5,
    });
    expect(appointmentsCount).toHaveBeenCalledWith({
      where: {
        patient_id: 'p1',
        status: { in: ['held', 'confirmed'] },
        appointment_datetime: { gt: expect.any(Date) as Date },
      },
    });
    expect(quotesFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          patient_id: 'p1',
          status: { in: ['pending', 'partially_paid'] },
          total_amount: { gt: 0 },
        },
      }),
    );
  });

  it('softDeletePatient marca la ficha y la cuenta, revoca canales e invitaciones, y no borra nada', async () => {
    const tx = {
      users: {
        update: jest.fn().mockResolvedValue({ phone: '+59171234567' }),
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 'user-2', phone: '+59171234567', phone_shared: true },
          ]),
      },
      patients: { updateMany: jest.fn(), delete: jest.fn() },
      chat_channel_identities: { updateMany: jest.fn() },
      patient_invites: { updateMany: jest.fn() },
    };
    const repo = new PrismaPatientsRepository({
      transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    } as never);

    await repo.softDeletePatient('user-1', 'doctor-1');

    expect(tx.users.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: {
        is_active: false,
        phone_shared: false,
        updated_at: expect.any(Date) as Date,
      },
      select: { phone: true },
    });
    // Compartía el número con otra ficha: ahora es solo de la otra.
    expect(tx.users.update).toHaveBeenCalledWith({
      where: { id: 'user-2' },
      data: { phone_shared: false },
    });
    expect(tx.patients.updateMany).toHaveBeenCalledWith({
      where: { user_id: 'user-1', deleted_at: null },
      data: expect.objectContaining({ deleted_by: 'doctor-1' }) as object,
    });
    expect(tx.chat_channel_identities.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.patient_invites.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.patients.delete).not.toHaveBeenCalled();
  });
});

describe('PrismaPatientsRepository.findRecentlyTreatedIds (CLI-266)', () => {
  it('agrupa por paciente los tratamientos del doctor, el más reciente primero, sin fichas eliminadas', async () => {
    const groupBy = jest
      .fn()
      .mockResolvedValue([{ patient_id: 'p2' }, { patient_id: 'p1' }]);
    const repo = new PrismaPatientsRepository({
      tooth_procedures: { groupBy },
    } as never);

    await expect(repo.findRecentlyTreatedIds('doctor-1', 8)).resolves.toEqual([
      'p2',
      'p1',
    ]);
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['patient_id'],
        where: { performed_by: 'doctor-1', patients: { deleted_at: null } },
        orderBy: [
          { _max: { procedure_date: 'desc' } },
          { _max: { created_at: 'desc' } },
        ],
        take: 8,
      }),
    );
  });
});

describe('PrismaPatientsRepository.findBriefs', () => {
  // Inicio del 21/12/2026 en Bolivia (UTC-4).
  const VISITS_BEFORE = new Date('2026-12-21T04:00:00.000Z');

  // Solo existe patients.findMany: tocar cualquier otro modelo rompería la prueba.
  function repoWith(findMany: jest.Mock) {
    return new PrismaPatientsRepository({ patients: { findMany } } as never);
  }

  it('trae el lote completo con un solo findMany: fichas no eliminadas, conteo de diagnósticos, antecedentes con la FUM, condiciones por display_order y medicamentos en el orden en que se cargaron', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await repoWith(findMany).findBriefs(['p1', 'p2'], VISITS_BEFORE);

    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledWith({
      where: { id: { in: ['p1', 'p2'] }, deleted_at: null },
      select: expect.objectContaining({
        id: true,
        _count: { select: { dental_exams: true } },
        medical_history: {
          select: {
            other_diseases: true,
            anesthesia_reactions: true,
            gestation_lmp_date: true,
          },
        },
        patient_medical_conditions: {
          select: { medical_conditions: { select: { name: true } } },
          orderBy: { medical_conditions: { display_order: 'asc' } },
        },
        patient_medications: {
          select: { drug_name: true },
          orderBy: { created_at: 'asc' },
        },
      }) as unknown,
    });
  });

  it('de las citas pide solo la última visita: confirmada o atendida, anterior al corte, con el nombre del tratamiento', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await repoWith(findMany).findBriefs(['p1'], VISITS_BEFORE);

    const [[{ select }]] = findMany.mock.calls as [
      [{ select: { appointments: unknown } }],
    ];
    expect(select.appointments).toEqual({
      where: {
        status: { in: ['confirmed', 'attended'] },
        appointment_datetime: { lt: VISITS_BEFORE },
      },
      orderBy: { appointment_datetime: 'desc' },
      take: 1,
      select: {
        appointment_datetime: true,
        treatments: { select: { name: true } },
      },
    });
  });

  it('mapea cada fila al resumen del paciente', async () => {
    const visit = new Date('2026-12-18T14:30:00.000Z');
    // FUM de hace 10 semanas a la fecha real: el embarazo se calcula a hoy.
    const lmp = new Date(Date.now() - 70 * 86_400_000);
    const findMany = jest.fn().mockResolvedValue([
      {
        id: 'p1',
        _count: { dental_exams: 2 },
        medical_history: {
          other_diseases: 'Gastritis',
          anesthesia_reactions: false,
          gestation_lmp_date: lmp,
        },
        patient_medical_conditions: [
          { medical_conditions: { name: 'Alergias' } },
          { medical_conditions: { name: 'Asma' } },
        ],
        patient_medications: [
          { drug_name: 'Warfarina 5 mg' },
          { drug_name: 'Ácido fólico' },
        ],
        appointments: [
          { appointment_datetime: visit, treatments: { name: 'Limpieza' } },
        ],
      },
      {
        id: 'p2',
        _count: { dental_exams: 0 },
        medical_history: null,
        patient_medical_conditions: [],
        patient_medications: [],
        appointments: [],
      },
    ]);

    await expect(
      repoWith(findMany).findBriefs(['p1', 'p2'], VISITS_BEFORE),
    ).resolves.toEqual([
      {
        patientId: 'p1',
        hasMedicalHistory: true,
        conditions: ['Alergias', 'Asma'],
        otherDiseases: 'Gastritis',
        anesthesiaReactions: false,
        medications: ['Warfarina 5 mg', 'Ácido fólico'],
        pregnant: true,
        dentalExamsCount: 2,
        lastVisit: { date: visit, treatmentName: 'Limpieza' },
      },
      {
        patientId: 'p2',
        hasMedicalHistory: false,
        conditions: [],
        otherDiseases: null,
        anesthesiaReactions: null,
        medications: [],
        pregnant: false,
        dentalExamsCount: 0,
        lastVisit: null,
      },
    ]);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('sin fichas encontradas devuelve una lista vacía', async () => {
    const findMany = jest.fn().mockResolvedValue([]);

    await expect(
      repoWith(findMany).findBriefs(['p-desconocido'], VISITS_BEFORE),
    ).resolves.toEqual([]);
  });
});
