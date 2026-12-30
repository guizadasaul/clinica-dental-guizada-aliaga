import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PatientsService } from './patients.service';
import { PatientRepository } from '../domain/PatientRepository';
import { Patient } from '../domain/Patient';
import type { PatientBrief } from '../domain/PatientBrief';
import { UserRepository } from '../../auth/domain/UserRepository';
import { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { TreatmentRepository } from '../../treatments/domain/TreatmentRepository';
import type { Treatment } from '../../treatments/domain/Treatment';
import type { TreatmentApplicationType } from '../../treatments/domain/TreatmentApplicationType';
import { DiagnosisRepository } from '../../diagnoses/domain/DiagnosisRepository';
import type { Diagnosis } from '../../diagnoses/domain/Diagnosis';
import { MedicalConditionRepository } from '../../medical-conditions/domain/MedicalConditionRepository';
import type { MedicalCondition } from '../../medical-conditions/domain/MedicalCondition';
import { AccountPhoneService } from '../../auth/application/account-phone.service';
import { PhoneTakenError } from '../../auth/domain/exceptions/PhoneTakenError';
import { SupabaseAdminService } from '../../auth/infrastructure/SupabaseAdminService';
import * as toothSurfaceValidator from '../../shared/validators/tooth-surface.validator';

const DOCTOR_AUTH_ID = 'doctor-auth-1';
const PATIENT_AUTH_ID = 'patient-auth-1';

function makeAppUser(role: UserRole, id: string): User {
  return new User(
    id,
    `${id}-auth`,
    'x@example.com',
    role,
    'Name',
    null,
    null,
    true,
    new Date(),
    new Date(),
  );
}

function fakePatient(
  overrides: Partial<{
    id: string;
    userId: string;
    authUserId: string | null;
    assignedDoctorId: string | null;
  }> = {},
): Patient {
  return new Patient(
    overrides.id ?? 'patient-1',
    overrides.userId ?? 'user-1',
    'Juana',
    'Perez',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    '70011122',
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    new Date(),
    new Date(),
    overrides.assignedDoctorId ?? null,
  );
}

function fakeDiagnosis(overrides: Partial<Diagnosis> = {}): Diagnosis {
  return {
    id: 'diagnosis-1',
    categoryId: 'category-1',
    code: 'caries_segundo_grado',
    name: 'Caries de segundo grado',
    scope: 'single_tooth',
    modifier: 'black_class',
    color: '#dc2626',
    displayOrder: 0,
    suggestedTreatmentIds: [],
    ...overrides,
  };
}

function fakeTreatment(overrides: Partial<Treatment> = {}): Treatment {
  return {
    id: 'treatment-1',
    code: 'tratamiento',
    name: 'Tratamiento',
    description: null,
    basePrice: 100,
    estimatedMinutes: 30,
    applicationType: 'single_tooth',
    currency: 'BOB',
    categoryId: 'category-1',
    categoryCode: 'operatoria_dental',
    categoryName: 'Operatoria dental',
    categoryColor: '#16a34a',
    displayOrder: 0,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

const mockPatientRepo = {
  findAllWithUsers: jest.fn(),
  findWithUserByPatientId: jest.fn(),
  findRecentlyTreatedIds: jest.fn(),
  findBriefs: jest.fn(),
  findPatientById: jest.fn(),
  findByUserId: jest.fn(),
  findDeletionBlockers: jest.fn(),
  softDeletePatient: jest.fn(),
  create: jest.fn(),
  createWithPlaceholderUser: jest.fn(),
  findFieldOptions: jest
    .fn()
    .mockResolvedValue({ birthPlaces: [], zonas: [], ciudades: [] }),
  findByDocument: jest.fn(),
  updatePatient: jest.fn(),
  upsertMedicalHistory: jest.fn(),
  findMedicalHistory: jest.fn(),
  upsertHygieneHabits: jest.fn(),
  findHygieneHabits: jest.fn(),
  createClinicalExam: jest.fn(),
  findLatestClinicalExam: jest.fn(),
  findFirstClinicalExam: jest.fn(),
  createOdontogramEntries: jest.fn(),
  findOdontogramEntries: jest.fn(),
  createToothProcedures: jest.fn(),
  createToothProcedureGroup: jest.fn(),
  findToothProcedures: jest.fn(),
  appendOdontogramEntries: jest.fn(),
  createDentalExam: jest.fn(),
  findDentalExamVersions: jest.fn(),
  findCurrentDentalExam: jest.fn(),
  findDentalExam: jest.fn(),
};

const mockUserRepo = {
  findByAuthUserId: jest.fn(),
  findById: jest.fn(),
  findPhoneOwner: jest.fn(),
  findInactiveAccountsByPhone: jest.fn().mockResolvedValue([]),
  findByEmail: jest.fn(),
  upsertByAuthUserId: jest.fn(),
  createPlaceholder: jest.fn(),
  linkAuthIdentity: jest.fn(),
  updateContactInfo: jest.fn(),
};

const mockTreatmentRepo = {
  findActive: jest.fn(),
  findById: jest.fn(),
  findDefaultConsultation: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
};

const mockSupabaseAdminService = {
  setConfirmedPhone: jest.fn(),
  releasePhone: jest.fn(),
  findLogin: jest.fn(),
  hasEmailLogin: jest.fn(),
};

const mockDiagnosisRepo = {
  findCatalog: jest.fn(),
  findByCodes: jest.fn(),
};

const mockMedicalConditionRepo = {
  findCatalog: jest.fn(),
  findByCodes: jest.fn(),
};

function fakeMedicalCondition(
  overrides: Partial<MedicalCondition> = {},
): MedicalCondition {
  return {
    id: 'condition-1',
    code: 'diabetes',
    name: 'Diabetes',
    displayOrder: 0,
    ...overrides,
  };
}

/** Usuario de una ficha placeholder: todavía sin cuenta de Supabase. */
function unclaimedUser(): User {
  return new User(
    'user-1',
    null,
    null,
    UserRole.PATIENT,
    'Name',
    '71234567',
    null,
    true,
    new Date(),
    new Date(),
  );
}

describe('PatientsService', () => {
  let service: PatientsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        PatientsService,
        { provide: PatientRepository, useValue: mockPatientRepo },
        { provide: UserRepository, useValue: mockUserRepo },
        { provide: TreatmentRepository, useValue: mockTreatmentRepo },
        { provide: DiagnosisRepository, useValue: mockDiagnosisRepo },
        {
          provide: MedicalConditionRepository,
          useValue: mockMedicalConditionRepo,
        },
        // Las reglas del teléfono, de verdad: solo se simulan base y Supabase.
        AccountPhoneService,
        { provide: SupabaseAdminService, useValue: mockSupabaseAdminService },
      ],
    }).compile();
    service = module.get(PatientsService);
  });

  describe('createPatient', () => {
    beforeEach(() => {
      // Una persona ya registrada, con correo: cumple la regla de contacto
      // (CLI-181) aunque el alta no traiga teléfono ni correo.
      mockUserRepo.findById.mockReset();
      mockUserRepo.findById.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'target-user'),
      );
      mockUserRepo.findByEmail.mockReset();
      mockUserRepo.findByEmail.mockResolvedValue(null);
    });

    it('throws NotFoundException when the caller has no row in users', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(
        service.createPatient(PATIENT_AUTH_ID, undefined, {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('a patient targeting another userId is forbidden', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );

      await expect(
        service.createPatient(PATIENT_AUTH_ID, 'someone-elses-user-id', {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toThrow(ForbiddenException);
      expect(mockPatientRepo.create).not.toHaveBeenCalled();
    });

    it('a patient with no requested userId creates the ficha under their own id', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'caller-user-id' }),
      );

      await service.createPatient(PATIENT_AUTH_ID, undefined, {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'caller-user-id',
        expect.anything(),
      );
    });

    it('a patient targeting their own userId is allowed', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'caller-user-id' }),
      );

      await service.createPatient(PATIENT_AUTH_ID, 'caller-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'caller-user-id',
        expect.anything(),
      );
    });

    it('a doctor can create a ficha for an arbitrary userId (existing dashboard flow)', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'some-other-user-id' }),
      );

      await service.createPatient(DOCTOR_AUTH_ID, 'some-other-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'some-other-user-id',
        expect.anything(),
      );
    });

    // CLI-181: con userId, vale el contacto que la persona ya tenga guardado.
    it('con userId guarda el correo nuevo en el usuario antes de crear la ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(fakePatient());

      await service.createPatient(DOCTOR_AUTH_ID, 'some-other-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
        email: 'nuevo@mail.com',
      });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith(
        'some-other-user-id',
        { email: 'nuevo@mail.com' },
      );
    });

    // CLI-58: el doctor asignado es quien hace el alta, cuando es odontólogo.
    it('assigns the doctor doing the alta as assignedDoctorId', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'some-other-user-id' }),
      );

      await service.createPatient(DOCTOR_AUTH_ID, 'some-other-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'some-other-user-id',
        expect.objectContaining({ assignedDoctorId: 'doctor-id' }),
      );
    });

    it('leaves assignedDoctorId unset when a patient creates their own ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'caller-user-id' }),
      );

      await service.createPatient(PATIENT_AUTH_ID, undefined, {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'caller-user-id',
        expect.objectContaining({ assignedDoctorId: undefined }),
      );
    });

    describe('un odontólogo sin userId registra un paciente nuevo (CLI-171)', () => {
      const NEW_PATIENT = {
        firstName: 'Ana',
        lastNamePaternal: 'Arce',
        lastNameMaternal: 'Rojas',
        birthDate: new Date('1990-01-01'),
        phone: '71234567',
        documentType: 'ci',
        dni: '1234567',
      };

      beforeEach(() => {
        mockUserRepo.findByAuthUserId.mockResolvedValue(
          makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
        );
        mockPatientRepo.findByDocument.mockReset();
        mockPatientRepo.findByDocument.mockResolvedValue(null);
        mockUserRepo.findPhoneOwner.mockReset();
        mockUserRepo.findPhoneOwner.mockResolvedValue(null);
        mockPatientRepo.createWithPlaceholderUser.mockReset();
        mockPatientRepo.createWithPlaceholderUser.mockResolvedValue(
          fakePatient({ userId: 'new-user' }),
        );
      });

      it('crea el usuario placeholder y la ficha, asignada al doctor, sin tocar su propia ficha', async () => {
        await service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT);

        expect(mockPatientRepo.createWithPlaceholderUser).toHaveBeenCalledWith(
          { displayName: 'Ana Arce Rojas', phone: '71234567', email: null },
          expect.objectContaining({
            firstName: 'Ana',
            assignedDoctorId: 'doctor-id',
          }),
        );
        expect(mockPatientRepo.create).not.toHaveBeenCalled();
      });

      it('sin teléfono ni documento no consulta duplicados', async () => {
        await service.createPatient(DOCTOR_AUTH_ID, undefined, {
          firstName: 'Ana',
          lastNamePaternal: 'Arce',
          birthDate: new Date(),
          email: 'ana@mail.com',
        });

        expect(mockPatientRepo.findByDocument).not.toHaveBeenCalled();
        expect(mockUserRepo.findPhoneOwner).not.toHaveBeenCalled();
        expect(mockPatientRepo.createWithPlaceholderUser).toHaveBeenCalledWith(
          { displayName: 'Ana Arce', phone: null, email: 'ana@mail.com' },
          expect.anything(),
        );
      });

      // Un hijo que usa el número de su mamá: ella queda como contacto de emergencia.
      it('sin teléfono ni correo la ficha se crea igual', async () => {
        await service.createPatient(DOCTOR_AUTH_ID, undefined, {
          firstName: 'Ana',
          lastNamePaternal: 'Arce',
          birthDate: new Date(),
          emergencyContactPhone: '+59171234567',
        });
        expect(mockPatientRepo.createWithPlaceholderUser).toHaveBeenCalledWith(
          { displayName: 'Ana Arce', phone: null, email: null },
          expect.anything(),
        );
      });

      it('solo con teléfono alcanza', async () => {
        await service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT);

        expect(mockUserRepo.findByEmail).not.toHaveBeenCalled();
        expect(mockPatientRepo.createWithPlaceholderUser).toHaveBeenCalledTimes(
          1,
        );
      });

      it('un correo que ya es de otra persona se bloquea y dice quién es', async () => {
        mockUserRepo.findByEmail.mockResolvedValue({
          ...makeAppUser(UserRole.PATIENT, 'someone'),
          displayName: 'Carla Cruz',
        });

        await expect(
          service.createPatient(DOCTOR_AUTH_ID, undefined, {
            ...NEW_PATIENT,
            email: 'carla@mail.com',
          }),
        ).rejects.toThrow('Ya existe Carla Cruz con ese correo');
        expect(
          mockPatientRepo.createWithPlaceholderUser,
        ).not.toHaveBeenCalled();
      });

      it('un documento que ya tiene ficha se bloquea y dice quién es', async () => {
        mockPatientRepo.findByDocument.mockResolvedValue(fakePatient());

        // fakePatient es "Juana Perez".
        await expect(
          service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT),
        ).rejects.toThrow('Ya existe Juana Perez con ese documento');
        expect(mockPatientRepo.findByDocument).toHaveBeenCalledWith(
          'ci',
          '1234567',
        );
        expect(
          mockPatientRepo.createWithPlaceholderUser,
        ).not.toHaveBeenCalled();
      });

      it('un teléfono que ya es de otra persona se bloquea y dice quién es', async () => {
        mockUserRepo.findPhoneOwner.mockResolvedValue({
          id: 'u-1',
          name: 'Carla Cruz',
        });

        await expect(
          service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT),
        ).rejects.toThrow(
          'Ese teléfono ya es de Carla Cruz. Si es de un familiar, deja vacío el teléfono del paciente y pon el número en el contacto de emergencia.',
        );
        expect(
          mockPatientRepo.createWithPlaceholderUser,
        ).not.toHaveBeenCalled();
      });

      it('si otra persona guarda el mismo teléfono a la vez, es un 409 y no un error interno', async () => {
        mockPatientRepo.createWithPlaceholderUser.mockRejectedValue(
          new PhoneTakenError(),
        );

        await expect(
          service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT),
        ).rejects.toThrow('Ese teléfono ya es de otra persona');
      });

      it('si igual choca el documento al crear (carrera), el mensaje habla del documento', async () => {
        mockPatientRepo.createWithPlaceholderUser.mockRejectedValue(
          new Error(
            'Unique constraint failed on the fields: (`document_type`,`dni`)',
          ),
        );

        await expect(
          service.createPatient(DOCTOR_AUTH_ID, undefined, NEW_PATIENT),
        ).rejects.toThrow('Ya existe un paciente con ese documento');
      });
    });

    it('un documento repetido al crear con userId ya no dice "ya tiene una ficha" (CLI-171)', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockRejectedValue(
        new Error(
          'Unique constraint failed on the fields: (`document_type`,`dni`)',
        ),
      );

      await expect(
        service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toThrow('Ya existe un paciente con ese documento');
    });

    it.each([
      ['a lowercase unique violation', new Error('violates unique index')],
    ])('also translates %s into ConflictException', async (_, error) => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockRejectedValue(error);

      await expect(
        service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toThrow(ConflictException);
    });

    it.each([
      ['any other error', new Error('connection lost')],
      ['a non-Error rejection', 'boom'],
    ])('propagates %s as is', async (_, error) => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockRejectedValue(error);

      await expect(
        service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toBe(error);
    });

    it('translates a unique-constraint violation into ConflictException', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockRejectedValue(
        new Error('Unique constraint failed'),
      );

      await expect(
        service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
          firstName: 'A',
          lastNamePaternal: 'B',
          birthDate: new Date(),
        }),
      ).rejects.toThrow(ConflictException);
    });

    // CLI-51: el teléfono vive en users.phone, un solo lugar donde se
    // escribe — createPatient lo sincroniza vía updateContactInfo, igual que
    // updatePatient ya hacía.
    it('syncs phone to users.phone via updateContactInfo before creating the ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );
      const callOrder: string[] = [];
      mockUserRepo.updateContactInfo.mockImplementation(() => {
        callOrder.push('updateContactInfo');
        return Promise.resolve(null);
      });
      mockPatientRepo.create.mockImplementation(() => {
        callOrder.push('create');
        return Promise.resolve(fakePatient({ userId: 'caller-user-id' }));
      });

      await service.createPatient(PATIENT_AUTH_ID, undefined, {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
        phone: '+59171112222',
      });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith(
        'caller-user-id',
        { phone: '+59171112222' },
      );
      // Antes de crear la ficha, para que la respuesta ya refleje el
      // teléfono nuevo (Patient.phone se lee via join a users).
      expect(callOrder).toEqual(['updateContactInfo', 'create']);
    });

    it('does not touch users.phone when phone is not provided', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'caller-user-id'),
      );
      mockPatientRepo.create.mockResolvedValue(
        fakePatient({ userId: 'caller-user-id' }),
      );

      await service.createPatient(PATIENT_AUTH_ID, undefined, {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockUserRepo.updateContactInfo).not.toHaveBeenCalled();
    });
  });

  describe('findAll', () => {
    it('passes no doctorId through by default (visibilidad compartida)', async () => {
      mockPatientRepo.findAllWithUsers.mockResolvedValue([]);

      await service.findAll();

      expect(mockPatientRepo.findAllWithUsers).toHaveBeenCalledWith(undefined);
    });

    it('forwards doctorId as a convenience filter when given', async () => {
      mockPatientRepo.findAllWithUsers.mockResolvedValue([]);

      await service.findAll('doctor-a');

      expect(mockPatientRepo.findAllWithUsers).toHaveBeenCalledWith('doctor-a');
    });
  });

  it('findRecentlyTreatedIds delega en el repo (CLI-266)', async () => {
    mockPatientRepo.findRecentlyTreatedIds.mockResolvedValue(['p1']);

    await expect(
      service.findRecentlyTreatedIds('doctor-a', 8),
    ).resolves.toEqual(['p1']);
    expect(mockPatientRepo.findRecentlyTreatedIds).toHaveBeenCalledWith(
      'doctor-a',
      8,
    );
  });

  describe('findBriefs', () => {
    const ID_A = '11111111-1111-4111-8111-111111111111';
    const ID_B = '22222222-2222-4222-8222-222222222222';
    const ID_C = '33333333-3333-4333-8333-333333333333';

    function brief(patientId: string): PatientBrief {
      return {
        patientId,
        hasMedicalHistory: false,
        conditions: [],
        otherDiseases: null,
        anesthesiaReactions: null,
        medications: [],
        pregnant: false,
        dentalExamsCount: 0,
        lastVisit: null,
      };
    }

    afterEach(() => {
      jest.useRealTimers();
    });

    it('pide las visitas anteriores al inicio de hoy en la hora de Bolivia (UTC-4)', async () => {
      mockPatientRepo.findBriefs.mockResolvedValue([]);

      // Las 23:30 del 21/12 en Bolivia ya son el 22/12 en UTC.
      await service.findBriefs([ID_A], new Date('2026-12-22T03:30:00.000Z'));

      expect(mockPatientRepo.findBriefs).toHaveBeenCalledWith(
        [ID_A],
        new Date('2026-12-21T04:00:00.000Z'),
      );
    });

    it('el corte cambia justo a la medianoche de Bolivia', async () => {
      mockPatientRepo.findBriefs.mockResolvedValue([]);

      await service.findBriefs([ID_A], new Date('2026-12-22T03:59:59.999Z'));
      await service.findBriefs([ID_A], new Date('2026-12-22T04:00:00.000Z'));

      expect(mockPatientRepo.findBriefs.mock.calls).toEqual([
        [[ID_A], new Date('2026-12-21T04:00:00.000Z')],
        [[ID_A], new Date('2026-12-22T04:00:00.000Z')],
      ]);
    });

    it('sin fecha usa la hora actual', async () => {
      jest.useFakeTimers({ now: new Date('2026-07-01T15:00:00.000Z') });
      mockPatientRepo.findBriefs.mockResolvedValue([]);

      await service.findBriefs([ID_A]);

      expect(mockPatientRepo.findBriefs).toHaveBeenCalledWith(
        [ID_A],
        new Date('2026-07-01T04:00:00.000Z'),
      );
    });

    it('devuelve los resúmenes en el orden pedido y omite las fichas que no vinieron', async () => {
      mockPatientRepo.findBriefs.mockResolvedValue([brief(ID_C), brief(ID_A)]);

      await expect(service.findBriefs([ID_A, ID_B, ID_C])).resolves.toEqual([
        brief(ID_A),
        brief(ID_C),
      ]);
    });

    it('un id repetido o en mayúsculas se pide una sola vez, en minúsculas, y encuentra su ficha', async () => {
      const lower = 'abcdef12-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      mockPatientRepo.findBriefs.mockResolvedValue([brief(lower), brief(ID_A)]);

      const result = await service.findBriefs([
        lower.toUpperCase(),
        ID_A,
        lower,
        ID_A,
      ]);

      expect(mockPatientRepo.findBriefs).toHaveBeenCalledWith(
        [lower, ID_A],
        expect.any(Date),
      );
      expect(result).toEqual([brief(lower), brief(ID_A)]);
    });

    it('si ninguna ficha existe devuelve una lista vacía', async () => {
      mockPatientRepo.findBriefs.mockResolvedValue([]);

      await expect(service.findBriefs([ID_A, ID_B])).resolves.toEqual([]);
    });
  });

  describe('lugar de nacimiento, zona y ciudad unificados (CLI-178)', () => {
    beforeEach(() => {
      mockPatientRepo.findFieldOptions.mockResolvedValue({
        birthPlaces: ['Cochabamba'],
        zonas: ['Zona Norte'],
        ciudades: ['Santa Cruz de la Sierra'],
      });
    });

    it('al crear reusa el valor ya guardado si coincide sin importar mayúsculas ni tildes', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(fakePatient());

      await service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
        birthPlace: 'cochabámba',
        zona: 'ZONA NORTE',
        ciudad: 'santa cruz de la sierra',
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'some-user-id',
        expect.objectContaining({
          birthPlace: 'Cochabamba',
          zona: 'Zona Norte',
          ciudad: 'Santa Cruz de la Sierra',
        }),
      );
    });

    it('un valor nuevo queda con mayúscula inicial por palabra', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(fakePatient());

      await service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
        zona: 'villa   de la paz',
      });

      expect(mockPatientRepo.create).toHaveBeenCalledWith(
        'some-user-id',
        expect.objectContaining({ zona: 'Villa de la Paz' }),
      );
    });

    it('sin lugar, zona ni ciudad no consulta los valores usados', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockPatientRepo.create.mockResolvedValue(fakePatient());
      mockPatientRepo.findFieldOptions.mockClear();

      await service.createPatient(DOCTOR_AUTH_ID, 'some-user-id', {
        firstName: 'A',
        lastNamePaternal: 'B',
        birthDate: new Date(),
      });

      expect(mockPatientRepo.findFieldOptions).not.toHaveBeenCalled();
    });

    it('al editar también unifica', async () => {
      mockPatientRepo.updatePatient.mockResolvedValue(fakePatient());

      await service.updatePatient('patient-1', {
        ciudad: 'SANTA CRUZ DE LA SIERRA',
      });

      expect(mockPatientRepo.updatePatient).toHaveBeenCalledWith('patient-1', {
        ciudad: 'Santa Cruz de la Sierra',
      });
    });

    it('findFieldOptions delega en el repositorio', async () => {
      await expect(service.findFieldOptions()).resolves.toEqual({
        birthPlaces: ['Cochabamba'],
        zonas: ['Zona Norte'],
        ciudades: ['Santa Cruz de la Sierra'],
      });
    });
  });

  // CLI-184: una cuenta dada de baja no ve su ficha.
  describe('cuenta dada de baja', () => {
    const inactive = { ...makeAppUser(UserRole.PATIENT, 'u'), isActive: false };

    it('findMyPatient lo rechaza con 403', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(inactive);

      await expect(service.findMyPatient(PATIENT_AUTH_ID)).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('findMyPatientStatus lo rechaza con 403', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(inactive);

      await expect(
        service.findMyPatientStatus(PATIENT_AUTH_ID),
      ).rejects.toThrow('Tu cuenta fue dada de baja.');
    });
  });

  // CLI-184: baja lógica de un paciente.
  describe('deletePatient', () => {
    const patientUser = (overrides: Record<string, unknown> = {}) => ({
      ...makeAppUser(UserRole.PATIENT, 'patient-user'),
      displayName: 'Ana Arce',
      ...overrides,
    });

    beforeEach(() => {
      mockUserRepo.findByAuthUserId.mockReset();
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-id'),
      );
      mockUserRepo.findById.mockReset();
      mockUserRepo.findById.mockResolvedValue(patientUser());
      mockPatientRepo.findDeletionBlockers.mockReset();
      mockPatientRepo.findDeletionBlockers.mockResolvedValue({
        futureAppointments: 0,
        balance: 0,
      });
      mockPatientRepo.findByUserId.mockReset();
      mockPatientRepo.findByUserId.mockResolvedValue(null);
      mockPatientRepo.softDeletePatient.mockReset();
    });

    it('da de baja al paciente anotando quién lo hizo', async () => {
      await service.deletePatient(DOCTOR_AUTH_ID, 'patient-user');

      expect(mockPatientRepo.softDeletePatient).toHaveBeenCalledWith(
        'patient-user',
        'doctor-id',
      );
    });

    it.each([
      ['no existe', null],
      ['no es un paciente', { role: UserRole.ODONTOLOGIST }],
      ['ya está dado de baja', { isActive: false }],
    ])('404 si %s', async (_, found) => {
      mockUserRepo.findById.mockResolvedValue(
        found === null ? null : patientUser(found),
      );

      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow(NotFoundException);
      expect(mockPatientRepo.softDeletePatient).not.toHaveBeenCalled();
    });

    it('409 con citas futuras, diciendo cuántas', async () => {
      mockPatientRepo.findDeletionBlockers.mockResolvedValue({
        futureAppointments: 2,
        balance: 0,
      });

      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow(
        'No se puede eliminar a Ana Arce: tiene 2 citas pendientes.',
      );
      expect(mockPatientRepo.softDeletePatient).not.toHaveBeenCalled();
    });

    it('409 con saldo pendiente, y junto con una cita lo dice todo', async () => {
      mockPatientRepo.findDeletionBlockers.mockResolvedValue({
        futureAppointments: 1,
        balance: 150.5,
      });

      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow(
        'tiene 1 cita pendiente y un saldo pendiente de Bs 150.50',
      );
      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow(ConflictException);
    });

    it('el mensaje nombra al paciente con el nombre de la ficha, no con el de la cuenta', async () => {
      // La cuenta es "Ana Arce"; la ficha (fakePatient) es "Juana Perez".
      mockPatientRepo.findByUserId.mockResolvedValue(fakePatient());
      mockPatientRepo.findDeletionBlockers.mockResolvedValue({
        futureAppointments: 0,
        balance: 130,
      });

      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow('No se puede eliminar a Juana Perez: tiene');
    });

    it('404 si quien llama no existe en la base', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(
        service.deletePatient(DOCTOR_AUTH_ID, 'patient-user'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('updatePatient', () => {
    beforeEach(() => {
      // clearAllMocks no borra implementaciones: un rechazo de un test no
      // tiene que filtrarse al siguiente.
      mockUserRepo.updateContactInfo.mockReset();
      mockUserRepo.findById.mockReset();
      mockPatientRepo.findPatientById.mockReset();
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.findByEmail.mockReset();
      mockUserRepo.findByEmail.mockResolvedValue(null);
      mockSupabaseAdminService.setConfirmedPhone.mockReset();
    });

    it('throws NotFoundException when the patient does not exist', async () => {
      mockPatientRepo.updatePatient.mockResolvedValue(null);

      await expect(
        service.updatePatient('missing', { firstName: 'X' }),
      ).rejects.toThrow(NotFoundException);
    });

    // El número de la mamá cargado en la ficha del hijo: se quita y queda libre.
    it('phone: null quita el teléfono y libera el acceso con él', async () => {
      const patient = fakePatient({ userId: 'user-1' });
      mockPatientRepo.findPatientById.mockResolvedValue(patient);
      mockPatientRepo.updatePatient.mockResolvedValue(patient);
      mockUserRepo.findById.mockResolvedValue({
        phone: patient.phone,
        authUserId: 'auth-1',
      });
      mockSupabaseAdminService.hasEmailLogin.mockResolvedValue(true);
      mockUserRepo.updateContactInfo.mockResolvedValue({
        authUserId: 'auth-1',
      });

      await service.updatePatient('patient-1', { phone: null });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        phone: null,
        phoneLoginError: null,
      });
      expect(mockSupabaseAdminService.releasePhone).toHaveBeenCalledWith(
        'auth-1',
        '+59170011122',
      );
    });

    it('no se puede quitar si es lo único con lo que entra', async () => {
      mockUserRepo.findById.mockResolvedValue({
        phone: '+59171234567',
        authUserId: 'auth-1',
      });
      mockSupabaseAdminService.hasEmailLogin.mockResolvedValue(false);

      await expect(
        service.updatePatient('patient-1', { phone: null }),
      ).rejects.toThrow('no se puede quitar');
      expect(mockUserRepo.updateContactInfo).not.toHaveBeenCalled();
    });

    it('updates the email on the linked user when provided', async () => {
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', {
        firstName: 'X',
        email: 'new@example.com',
      });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        email: 'new@example.com',
      });
    });

    it('does not touch the user when no email is provided', async () => {
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', { firstName: 'X' });

      expect(mockUserRepo.updateContactInfo).not.toHaveBeenCalled();
    });

    it('propagates a ConflictException raised by a duplicate email', async () => {
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.updateContactInfo.mockRejectedValue(
        new ConflictException('El email ya está en uso'),
      );

      await expect(
        service.updatePatient('patient-1', { email: 'taken@example.com' }),
      ).rejects.toThrow(ConflictException);
    });

    // CLI-181: se revisa antes de guardar nada y dice quién tiene el correo.
    it('un correo que ya es de otra persona se rechaza antes de guardar la ficha', async () => {
      mockUserRepo.findByEmail.mockResolvedValue({
        ...makeAppUser(UserRole.PATIENT, 'someone-else'),
        displayName: 'Carla Cruz',
      });

      await expect(
        service.updatePatient('patient-1', {
          firstName: 'X',
          email: 'carla@example.com',
        }),
      ).rejects.toThrow('Ya existe Carla Cruz con ese correo');
      expect(mockPatientRepo.updatePatient).not.toHaveBeenCalled();
    });

    it('el propio correo del paciente no cuenta como repetido', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', { email: 'same@example.com' });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        email: 'same@example.com',
      });
    });

    it('syncs the phone onto the linked user when provided', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.findById.mockResolvedValue(unclaimedUser());
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', {
        firstName: 'X',
        phone: '71234567',
      });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        phone: '71234567',
      });
    });

    it('confirms the phone in Supabase Auth before saving, and clears any previous flag', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      const linkedUser = makeAppUser(UserRole.PATIENT, 'user-1');
      mockUserRepo.findById.mockResolvedValue(linkedUser);
      mockSupabaseAdminService.setConfirmedPhone.mockResolvedValue({
        ok: true,
      });
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', { phone: '71234567' });

      expect(mockSupabaseAdminService.setConfirmedPhone).toHaveBeenCalledWith(
        linkedUser.authUserId,
        '+59171234567',
      );
      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        phone: '71234567',
        phoneLoginError: null,
      });
    });

    it('a phone already on another Supabase account is a 409 and nothing is saved (CLI-143)', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.findById.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockSupabaseAdminService.setConfirmedPhone.mockResolvedValue({
        ok: false,
        reason: 'phone_in_use',
      });
      // Una cuenta que ya se usó no se toca: el número es de esa persona.
      mockSupabaseAdminService.findLogin.mockResolvedValue({
        authUserId: 'otra-cuenta',
        hasSignedIn: true,
        usesGoogle: false,
      });

      await expect(
        service.updatePatient('patient-1', {
          firstName: 'X',
          phone: '71234567',
        }),
      ).rejects.toThrow('ya está registrado en otra cuenta');
      expect(mockPatientRepo.updatePatient).not.toHaveBeenCalled();
      expect(mockUserRepo.updateContactInfo).not.toHaveBeenCalled();
    });

    it('any other Supabase error saves the record but flags the phone as "unknown" (CLI-143)', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.findById.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockSupabaseAdminService.setConfirmedPhone.mockResolvedValue({
        ok: false,
        reason: 'unknown',
      });
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', { phone: '71234567' });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith('user-1', {
        phone: '71234567',
        phoneLoginError: 'unknown',
      });
    });

    it('does not confirm the phone in Supabase Auth when the linked user has no account yet', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockUserRepo.findById.mockResolvedValue(unclaimedUser());
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );

      await service.updatePatient('patient-1', { phone: '71234567' });

      expect(mockSupabaseAdminService.setConfirmedPhone).not.toHaveBeenCalled();
    });

    it('a phone change on a missing patient is a 404 before calling Supabase', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(null);

      await expect(
        service.updatePatient('missing', { phone: '71234567' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockSupabaseAdminService.setConfirmedPhone).not.toHaveBeenCalled();
    });

    it('returns the re-read record so the phone and its flag are fresh', async () => {
      const fresh = fakePatient({ id: 'patient-fresh', userId: 'user-1' });
      mockPatientRepo.updatePatient.mockResolvedValue(
        fakePatient({ userId: 'user-1' }),
      );
      mockPatientRepo.findPatientById.mockResolvedValue(fresh);

      await expect(
        service.updatePatient('patient-1', { email: 'new@example.com' }),
      ).resolves.toBe(fresh);
    });
  });

  describe('clinical history on a Patient whose linked user has no claimed account', () => {
    it('upsertMedicalHistory only depends on the patient existing, never on auth_user_id', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
      mockMedicalConditionRepo.findByCodes.mockResolvedValue([]);
      mockPatientRepo.upsertMedicalHistory.mockResolvedValue({});

      await expect(
        service.upsertMedicalHistory('patient-1', {}),
      ).resolves.toBeDefined();
      expect(mockUserRepo.findByAuthUserId).not.toHaveBeenCalled();
    });
  });

  describe('upsertMedicalHistory — condiciones médicas (CLI-50)', () => {
    beforeEach(() => {
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
    });

    it('resolves condition codes against the catalog and passes ids to the repository', async () => {
      mockMedicalConditionRepo.findByCodes.mockResolvedValue([
        fakeMedicalCondition({ id: 'cond-diabetes', code: 'diabetes' }),
        fakeMedicalCondition({ id: 'cond-asma', code: 'asma' }),
      ]);
      mockPatientRepo.upsertMedicalHistory.mockResolvedValue({});

      await service.upsertMedicalHistory('patient-1', {
        conditions: [
          { code: 'diabetes' },
          { code: 'asma', notes: 'Usa inhalador' },
        ],
      });

      expect(mockMedicalConditionRepo.findByCodes).toHaveBeenCalledWith([
        'diabetes',
        'asma',
      ]);
      expect(mockPatientRepo.upsertMedicalHistory).toHaveBeenCalledWith(
        'patient-1',
        expect.objectContaining({
          conditions: [
            { medicalConditionId: 'cond-diabetes', notes: undefined },
            { medicalConditionId: 'cond-asma', notes: 'Usa inhalador' },
          ],
        }),
      );
    });

    it('rejects an unknown condition code with 400, without touching the repository', async () => {
      mockMedicalConditionRepo.findByCodes.mockResolvedValue([]);

      await expect(
        service.upsertMedicalHistory('patient-1', {
          conditions: [{ code: 'inventada' }],
        }),
      ).rejects.toThrow(BadRequestException);
      expect(mockPatientRepo.upsertMedicalHistory).not.toHaveBeenCalled();
    });

    it('passes medications and gestation/anesthesia fields straight through', async () => {
      mockMedicalConditionRepo.findByCodes.mockResolvedValue([]);
      mockPatientRepo.upsertMedicalHistory.mockResolvedValue({});

      const gestationLmpDate = new Date('2026-06-01');
      await service.upsertMedicalHistory('patient-1', {
        otherDiseases: 'Asma leve',
        gestationLmpDate,
        anesthesiaReactions: null,
        medications: [
          { drugName: 'Metformina', dose: '850mg', frequency: '1x día' },
        ],
      });

      expect(mockPatientRepo.upsertMedicalHistory).toHaveBeenCalledWith(
        'patient-1',
        expect.objectContaining({
          otherDiseases: 'Asma leve',
          gestationLmpDate,
          anesthesiaReactions: null,
          medications: [
            { drugName: 'Metformina', dose: '850mg', frequency: '1x día' },
          ],
        }),
      );
    });
  });

  // CLI-226: el registro lo orquesta TreatmentPlanService (prepara, guarda
  // con el presupuesto en una transacción, y anota el odontograma). Acá se
  // prueba la parte de PatientsService con el mismo recorrido, guardando con
  // los métodos del repositorio de pacientes.
  describe('prepareToothProcedure + recordTreatmentInOdontogram — reglas de aplicación', () => {
    const baseInput = { treatmentId: 'treatment-1', priceCharged: 100 };

    async function createToothProcedure(
      patientId: string,
      authUserId: string,
      data: Parameters<PatientsService['prepareToothProcedure']>[2],
    ): Promise<unknown> {
      const { treatment, procedures } = await service.prepareToothProcedure(
        patientId,
        authUserId,
        data,
      );
      const created: unknown =
        procedures.kind === 'group'
          ? await mockPatientRepo.createToothProcedureGroup(
              patientId,
              procedures.group,
            )
          : await mockPatientRepo.createToothProcedures(
              patientId,
              procedures.rows,
            );
      await service.recordTreatmentInOdontogram(
        patientId,
        treatment,
        data.notes,
      );
      return created;
    }

    beforeEach(() => {
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
      // Con diagnóstico terminado (CLI-189): sin examen no se registran tratamientos.
      mockPatientRepo.findCurrentDentalExam.mockResolvedValue({ id: 'exam-1' });
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-1'),
      );
      mockPatientRepo.createToothProcedures.mockImplementation(
        (_patientId: string, rows: Record<string, unknown>[]) =>
          Promise.resolve(rows.map((r, i) => ({ id: `proc-${i}`, ...r }))),
      );
      mockPatientRepo.createToothProcedureGroup.mockImplementation(
        (
          _patientId: string,
          data: { teeth: { toothNumber: number }[]; priceCharged: number },
        ) =>
          Promise.resolve(
            data.teeth.map((tooth, i) => ({
              id: `proc-${i}`,
              toothNumber: tooth.toothNumber,
              priceCharged: data.priceCharged,
            })),
          ),
      );
      mockPatientRepo.findOdontogramEntries.mockResolvedValue([]);
      mockPatientRepo.appendOdontogramEntries.mockResolvedValue([]);
    });

    it('rejects (409) a patient with no diagnosis yet and creates nothing (CLI-189)', async () => {
      mockPatientRepo.findCurrentDentalExam.mockResolvedValue(null);

      await expect(
        createToothProcedure('patient-1', DOCTOR_AUTH_ID, {
          ...baseInput,
          teeth: [{ number: 16, surfaces: [] }],
        }),
      ).rejects.toThrow('Primero termina el diagnóstico del paciente.');
      expect(mockPatientRepo.createToothProcedures).not.toHaveBeenCalled();
      expect(mockPatientRepo.createToothProcedureGroup).not.toHaveBeenCalled();
    });

    it('rejects a nonexistent treatment with 404', async () => {
      mockTreatmentRepo.findById.mockResolvedValue(null);

      await expect(
        createToothProcedure('patient-1', 'doctor-auth-1', {
          ...baseInput,
          teeth: [{ number: 16 }],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects a caller that has no row in users with 404', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(
        createToothProcedure('patient-1', 'doctor-auth-1', {
          ...baseInput,
          teeth: [{ number: 16 }],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    // Las entries vienen de la más nueva a la más vieja: la condición que se
    // conserva por diente es la vigente, no una anterior.
    it('keeps the latest known condition of each tooth in the generated entries', async () => {
      mockTreatmentRepo.findById.mockResolvedValue(
        fakeTreatment({ applicationType: 'full_mouth' }),
      );
      mockPatientRepo.findOdontogramEntries.mockResolvedValue([
        { toothNumber: 11, toothCondition: 'obturado' },
        { toothNumber: 11, toothCondition: 'caries' },
      ]);

      await createToothProcedure('patient-1', 'doctor-auth-1', {
        ...baseInput,
        teeth: [],
      });

      const [, entries] = mockPatientRepo.appendOdontogramEntries.mock
        .calls[0] as [
        string,
        { toothNumber: number; toothCondition: string }[],
      ];
      expect(entries.find((e) => e.toothNumber === 11)?.toothCondition).toBe(
        'obturado',
      );
      expect(entries.find((e) => e.toothNumber === 12)?.toothCondition).toBe(
        'sano',
      );
    });

    describe('applicationType: single_tooth', () => {
      beforeEach(() => {
        mockTreatmentRepo.findById.mockResolvedValue(
          fakeTreatment({ applicationType: 'single_tooth' }),
        );
      });

      it('rejects with no teeth', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('rejects with 2 teeth', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16 }, { number: 17 }],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('creates a single row with its own surfaces', async () => {
        const result = await createToothProcedure(
          'patient-1',
          'doctor-auth-1',
          {
            ...baseInput,
            teeth: [{ number: 16, surfaces: ['occlusal'] }],
          },
        );

        expect(result).toHaveLength(1);
        expect(mockPatientRepo.createToothProcedures).toHaveBeenCalledWith(
          'patient-1',
          [
            expect.objectContaining({
              toothNumber: 16,
              priceCharged: 100,
              quantity: 1,
              surfaceCodes: ['occlusal'],
            }),
          ],
        );
      });

      it('rejects an unknown surface code with 400', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16, surfaces: ['inventada'] }],
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPatientRepo.createToothProcedures).not.toHaveBeenCalled();
      });

      it('rethrows an unexpected validation error as is, not as a 400', async () => {
        const boom = new Error('bug inesperado');
        const spy = jest
          .spyOn(toothSurfaceValidator, 'assertValidSurfacesForTooth')
          .mockImplementation(() => {
            throw boom;
          });

        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16, surfaces: ['occlusal'] }],
          }),
        ).rejects.toBe(boom);
        spy.mockRestore();
      });

      // CLI-49: 16 es un molar (posterior) — no tiene borde incisal.
      it('rejects a surface that is anatomically impossible for the tooth with 400', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16, surfaces: ['incisal'] }],
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPatientRepo.createToothProcedures).not.toHaveBeenCalled();
      });

      // 11 es un incisivo superior (anterior) — incisal sí, occlusal no; palatal sí, lingual no.
      it('accepts incisal and palatal on an upper anterior tooth', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 11, surfaces: ['incisal', 'palatal'] }],
          }),
        ).resolves.toHaveLength(1);
      });

      // 41 es un incisivo inferior — lingual sí, palatal no.
      it('rejects palatal on a lower tooth with 400', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 41, surfaces: ['palatal'] }],
          }),
        ).rejects.toThrow(BadRequestException);
      });
    });

    describe('applicationType: multiple_teeth', () => {
      beforeEach(() => {
        mockTreatmentRepo.findById.mockResolvedValue(
          fakeTreatment({ applicationType: 'multiple_teeth' }),
        );
      });

      it('rejects with no teeth', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('accepts a single tooth ("1 o varios dientes")', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16 }],
          }),
        ).resolves.toHaveLength(1);
      });

      // CLI-53: el precio del grupo se crea una sola vez (application_groups,
      // vía createToothProcedureGroup), no una fila por diente con ceros de
      // relleno en las hermanas.
      it('calls createToothProcedureGroup once, with all teeth sorted, each keeping its own surfaces', async () => {
        await createToothProcedure('patient-1', 'doctor-auth-1', {
          ...baseInput,
          teeth: [
            { number: 18, surfaces: ['mesial'] },
            { number: 16, surfaces: ['occlusal'] },
            { number: 17, surfaces: ['distal'] },
          ],
        });

        expect(mockPatientRepo.createToothProcedureGroup).toHaveBeenCalledWith(
          'patient-1',
          {
            treatmentId: 'treatment-1',
            teeth: [
              { toothNumber: 16, surfaceCodes: ['occlusal'] },
              { toothNumber: 17, surfaceCodes: ['distal'] },
              { toothNumber: 18, surfaceCodes: ['mesial'] },
            ],
            priceCharged: 100,
            procedureDate: undefined,
            notes: undefined,
            performedBy: 'doctor-1',
          },
        );
        expect(mockPatientRepo.createToothProcedures).not.toHaveBeenCalled();
      });

      // CLI-49: la validación anatómica corre por diente, incluso en un grupo.
      it('rejects the whole batch if any tooth has an anatomically invalid surface', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [
              { number: 16, surfaces: ['occlusal'] },
              { number: 11, surfaces: ['occlusal'] },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
        expect(mockPatientRepo.createToothProcedures).not.toHaveBeenCalled();
      });
    });

    describe.each([
      ['upper_arch', 16],
      ['lower_arch', 16],
      ['full_mouth', 32],
    ] as [TreatmentApplicationType, number][])(
      'applicationType: %s',
      (applicationType, expectedTeethCount) => {
        beforeEach(() => {
          mockTreatmentRepo.findById.mockResolvedValue(
            fakeTreatment({ applicationType }),
          );
        });

        it('rejects when a tooth is specified', async () => {
          await expect(
            createToothProcedure('patient-1', 'doctor-auth-1', {
              ...baseInput,
              teeth: [{ number: 16 }],
            }),
          ).rejects.toThrow(BadRequestException);
        });

        it(`creates a single row with no tooth and generates ${expectedTeethCount} odontogram entries`, async () => {
          await createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [],
          });

          expect(mockPatientRepo.createToothProcedures).toHaveBeenCalledWith(
            'patient-1',
            [expect.objectContaining({ toothNumber: null })],
          );
          expect(mockPatientRepo.appendOdontogramEntries).toHaveBeenCalledTimes(
            1,
          );
          const [, entries] = mockPatientRepo.appendOdontogramEntries.mock
            .calls[0] as [string, Record<string, unknown>[]];
          expect(entries).toHaveLength(expectedTeethCount);
          // CLI-52: diagnosisDescription ya no se rellena con el nombre del
          // tratamiento — es redundante con treatmentId.
          expect(entries[0]).not.toHaveProperty('diagnosisDescription');
        });
      },
    );

    // general/soft_tissue/frenulum/prosthesis/orthodontic/unit/box comparten
    // exactamente el mismo camino (sin diente, sin odontograma) — general
    // alcanza como representante.
    describe('applicationType: general', () => {
      beforeEach(() => {
        mockTreatmentRepo.findById.mockResolvedValue(
          fakeTreatment({ applicationType: 'general' }),
        );
      });

      it('rejects when a tooth is specified', async () => {
        await expect(
          createToothProcedure('patient-1', 'doctor-auth-1', {
            ...baseInput,
            teeth: [{ number: 16 }],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('creates a single row with no tooth and does not touch the odontogram', async () => {
        const result = await createToothProcedure(
          'patient-1',
          'doctor-auth-1',
          { ...baseInput, teeth: [] },
        );

        expect(result).toHaveLength(1);
        expect(mockPatientRepo.appendOdontogramEntries).not.toHaveBeenCalled();
      });
    });

    describe('applicationType: unit', () => {
      beforeEach(() => {
        mockTreatmentRepo.findById.mockResolvedValue(
          fakeTreatment({ applicationType: 'unit', basePrice: 20 }),
        );
      });

      it('stores quantity on the row (priceCharged ya viene calculado por el caller)', async () => {
        await createToothProcedure('patient-1', 'doctor-auth-1', {
          treatmentId: 'treatment-1',
          priceCharged: 60,
          quantity: 3,
          teeth: [],
        });

        expect(mockPatientRepo.createToothProcedures).toHaveBeenCalledWith(
          'patient-1',
          [
            expect.objectContaining({
              toothNumber: null,
              priceCharged: 60,
              quantity: 3,
            }),
          ],
        );
      });
    });
  });

  describe('createDentalExam', () => {
    const baseInput = {
      findings: [
        {
          diagnosisCode: 'caries_segundo_grado',
          toothNumbers: [16],
          modifierValue: 'clase_ii',
        },
      ],
    };

    beforeEach(() => {
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.ODONTOLOGIST, 'doctor-1'),
      );
      mockDiagnosisRepo.findByCodes.mockResolvedValue([fakeDiagnosis()]);
      mockPatientRepo.createDentalExam.mockResolvedValue({
        id: 'exam-1',
        patientId: 'patient-1',
        version: 1,
        recordedBy: 'doctor-1',
        recordedByName: 'Name',
        recordedAt: new Date(),
        changeReason: null,
        notes: null,
        findings: [],
      });
    });

    it('rejects a nonexistent patient with 404', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(null);

      await expect(
        service.createDentalExam('patient-1', DOCTOR_AUTH_ID, baseInput),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects an unauthenticated caller not found in the app DB', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(
        service.createDentalExam('patient-1', DOCTOR_AUTH_ID, baseInput),
      ).rejects.toThrow(NotFoundException);
    });

    it('rejects an unknown diagnosisCode', async () => {
      mockDiagnosisRepo.findByCodes.mockResolvedValue([]);

      await expect(
        service.createDentalExam('patient-1', DOCTOR_AUTH_ID, baseInput),
      ).rejects.toThrow(BadRequestException);
    });

    it('passes recordedBy as the app user id (not the auth uid) to the repository', async () => {
      await service.createDentalExam('patient-1', DOCTOR_AUTH_ID, baseInput);

      const [patientId, recordedBy] = mockPatientRepo.createDentalExam.mock
        .calls[0] as [string, string, unknown];
      expect(patientId).toBe('patient-1');
      expect(recordedBy).toBe('doctor-1');
    });

    describe('scope: single_tooth', () => {
      it('rejects zero teeth', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              {
                diagnosisCode: 'caries_segundo_grado',
                toothNumbers: [],
                modifierValue: 'clase_ii',
              },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('rejects more than one tooth', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              {
                diagnosisCode: 'caries_segundo_grado',
                toothNumbers: [16, 17],
                modifierValue: 'clase_ii',
              },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('sends a single finding row with no applicationGroupId', async () => {
        await service.createDentalExam('patient-1', DOCTOR_AUTH_ID, baseInput);

        const [, , data] = mockPatientRepo.createDentalExam.mock.calls[0] as [
          string,
          string,
          { findings: Record<string, unknown>[] },
        ];
        expect(data.findings).toHaveLength(1);
        expect(data.findings[0]).toMatchObject({
          diagnosisId: 'diagnosis-1',
          toothNumber: 16,
          toothType: 'permanent',
          applicationGroupId: undefined,
        });
      });
    });

    describe('scope: multiple_teeth', () => {
      beforeEach(() => {
        mockDiagnosisRepo.findByCodes.mockResolvedValue([
          fakeDiagnosis({
            code: 'gingivitis',
            scope: 'multiple_teeth',
            modifier: 'none',
          }),
        ]);
      });

      it('rejects zero teeth', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [{ diagnosisCode: 'gingivitis', toothNumbers: [] }],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('shares one applicationGroupId across every tooth row', async () => {
        await service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
          findings: [
            { diagnosisCode: 'gingivitis', toothNumbers: [16, 17, 18] },
          ],
        });

        const [, , data] = mockPatientRepo.createDentalExam.mock.calls[0] as [
          string,
          string,
          { findings: { applicationGroupId?: string }[] },
        ];
        expect(data.findings).toHaveLength(3);
        const groupIds = new Set(
          data.findings.map((f) => f.applicationGroupId),
        );
        expect(groupIds.size).toBe(1);
        expect([...groupIds][0]).toBeDefined();
      });
    });

    describe('scope: general', () => {
      beforeEach(() => {
        mockDiagnosisRepo.findByCodes.mockResolvedValue([
          fakeDiagnosis({
            code: 'lesion_lengua',
            scope: 'general',
            modifier: 'none',
          }),
        ]);
      });

      it('rejects when teeth are specified', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [{ diagnosisCode: 'lesion_lengua', toothNumbers: [16] }],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('creates a single toothless finding row', async () => {
        await service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
          findings: [{ diagnosisCode: 'lesion_lengua' }],
        });

        const [, , data] = mockPatientRepo.createDentalExam.mock.calls[0] as [
          string,
          string,
          { findings: Record<string, unknown>[] },
        ];
        expect(data.findings).toHaveLength(1);
        expect(data.findings[0]['toothNumber']).toBeUndefined();
        expect(data.findings[0]['diagnosisId']).toBe('diagnosis-1');
      });
    });

    describe('modifier rules', () => {
      it('rejects a modifierValue when the diagnosis has no modifier', async () => {
        mockDiagnosisRepo.findByCodes.mockResolvedValue([
          fakeDiagnosis({ code: 'endodoncia', modifier: 'none' }),
        ]);

        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              {
                diagnosisCode: 'endodoncia',
                toothNumbers: [16],
                modifierValue: 'clase_i',
              },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('rejects a missing black_class modifier', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              { diagnosisCode: 'caries_segundo_grado', toothNumbers: [16] },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('rejects a mobility_grade value on a black_class diagnosis', async () => {
        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              {
                diagnosisCode: 'caries_segundo_grado',
                toothNumbers: [16],
                modifierValue: 'grado_ii',
              },
            ],
          }),
        ).rejects.toThrow(BadRequestException);
      });

      it('rejects a mobility_grade diagnosis without a grade', async () => {
        mockDiagnosisRepo.findByCodes.mockResolvedValue([
          fakeDiagnosis({
            code: 'movilidad_dental',
            modifier: 'mobility_grade',
          }),
        ]);

        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              { diagnosisCode: 'movilidad_dental', toothNumbers: [21] },
            ],
          }),
        ).rejects.toThrow('requiere un grado de movilidad');
      });

      it('accepts a matching mobility_grade modifier', async () => {
        mockDiagnosisRepo.findByCodes.mockResolvedValue([
          fakeDiagnosis({
            code: 'movilidad_dental',
            modifier: 'mobility_grade',
          }),
        ]);

        await expect(
          service.createDentalExam('patient-1', DOCTOR_AUTH_ID, {
            findings: [
              {
                diagnosisCode: 'movilidad_dental',
                toothNumbers: [21],
                modifierValue: 'grado_ii',
              },
            ],
          }),
        ).resolves.toBeDefined();
      });
    });
  });

  // Lecturas y escrituras simples: primero validan que el paciente exista
  // (404 si no) y después delegan en el repositorio.
  describe('operaciones que solo exigen que el paciente exista', () => {
    const cases = [
      ['findMedicalHistory', 'findMedicalHistory', []],
      [
        'upsertHygieneHabits',
        'upsertHygieneHabits',
        [{ usesToothbrush: true }],
      ],
      ['findHygieneHabits', 'findHygieneHabits', []],
      ['createClinicalExam', 'createClinicalExam', [{ tartar: 'leve' }]],
      ['findLatestClinicalExam', 'findLatestClinicalExam', []],
      [
        'createOdontogramEntries',
        'createOdontogramEntries',
        [[{ toothNumber: 11, toothCondition: 'sano' }]],
      ],
      ['findOdontogramEntries', 'findOdontogramEntries', []],
      ['findToothProcedures', 'findToothProcedures', []],
      ['findDentalExamVersions', 'findDentalExamVersions', []],
      ['findCurrentDentalExam', 'findCurrentDentalExam', []],
    ] as const;

    it.each(cases)(
      '%s delega en el repositorio',
      async (method, repoMethod, args) => {
        mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
        mockPatientRepo[repoMethod].mockResolvedValue('resultado');

        const call = service[method] as (...a: unknown[]) => Promise<unknown>;
        await expect(call.call(service, 'patient-1', ...args)).resolves.toBe(
          'resultado',
        );
        expect(mockPatientRepo[repoMethod]).toHaveBeenCalledWith(
          'patient-1',
          ...args,
        );
      },
    );

    it.each(cases)(
      '%s responde 404 si el paciente no existe',
      async (method, repoMethod, args) => {
        mockPatientRepo.findPatientById.mockResolvedValue(null);

        const call = service[method] as (...a: unknown[]) => Promise<unknown>;
        await expect(call.call(service, 'missing', ...args)).rejects.toThrow(
          NotFoundException,
        );
        expect(mockPatientRepo[repoMethod]).not.toHaveBeenCalled();
      },
    );
  });

  describe('findDentalExam', () => {
    beforeEach(() => {
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
    });

    it('devuelve el examen del paciente', async () => {
      mockPatientRepo.findDentalExam.mockResolvedValue({ id: 'exam-1' });

      await expect(
        service.findDentalExam('patient-1', 'exam-1'),
      ).resolves.toEqual({ id: 'exam-1' });
      expect(mockPatientRepo.findDentalExam).toHaveBeenCalledWith(
        'patient-1',
        'exam-1',
      );
    });

    it('responde 404 si el examen no existe o es de otro paciente', async () => {
      mockPatientRepo.findDentalExam.mockResolvedValue(null);

      await expect(
        service.findDentalExam('patient-1', 'exam-ajeno'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('findMyPatient', () => {
    it('devuelve la ficha del usuario autenticado', async () => {
      const patient = fakePatient();
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(patient);

      await expect(service.findMyPatient(PATIENT_AUTH_ID)).resolves.toBe(
        patient,
      );
      expect(mockPatientRepo.findByUserId).toHaveBeenCalledWith('user-1');
    });

    it('responde 404 si el usuario no existe en la base', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(service.findMyPatient(PATIENT_AUTH_ID)).rejects.toThrow(
        'Usuario autenticado no encontrado',
      );
    });

    it('responde 404 si el usuario todavía no tiene ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(null);

      await expect(service.findMyPatient(PATIENT_AUTH_ID)).rejects.toThrow(
        'No tienes un perfil de paciente registrado',
      );
    });
  });

  describe('findOneWithUser', () => {
    it('devuelve la ficha con su cuenta', async () => {
      const row = { userId: 'user-1', patient: fakePatient() };
      mockPatientRepo.findWithUserByPatientId.mockResolvedValue(row);

      await expect(service.findOneWithUser('patient-1')).resolves.toBe(row);
      expect(mockPatientRepo.findWithUserByPatientId).toHaveBeenCalledWith(
        'patient-1',
      );
    });

    it('responde 404 si no existe o está dada de baja', async () => {
      mockPatientRepo.findWithUserByPatientId.mockResolvedValue(null);

      await expect(service.findOneWithUser('patient-x')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('updateMyContact', () => {
    const emailLogin = {
      uid: PATIENT_AUTH_ID,
      email: 'juana@gmail.com',
      phone: null,
      displayName: 'Juana',
      photoUrl: null,
    };
    const phoneLogin = { ...emailLogin, email: null, phone: '59170011122' };

    beforeEach(() => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(fakePatient());
      mockPatientRepo.findPatientById.mockResolvedValue(fakePatient());
      mockPatientRepo.updatePatient.mockResolvedValue(fakePatient());
      mockUserRepo.findById.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockSupabaseAdminService.setConfirmedPhone.mockResolvedValue({
        ok: true,
      });
    });

    it('quien entra con correo no puede cambiar ese correo', async () => {
      await expect(
        service.updateMyContact(emailLogin, { email: 'otro@gmail.com' }),
      ).rejects.toThrow('Entras a tu cuenta con este correo');
      expect(mockPatientRepo.updatePatient).not.toHaveBeenCalled();
    });

    it('quien entra con teléfono no puede cambiar ese teléfono', async () => {
      await expect(
        service.updateMyContact(phoneLogin, { phone: '+59171234567' }),
      ).rejects.toThrow('Entras a tu cuenta con este teléfono');
      expect(mockPatientRepo.updatePatient).not.toHaveBeenCalled();
    });

    it('quien entra con correo cambia su teléfono como lo haría la clínica', async () => {
      await service.updateMyContact(emailLogin, { phone: '+59171234567' });

      expect(mockSupabaseAdminService.setConfirmedPhone).toHaveBeenCalled();
      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ phone: '+59171234567' }),
      );
    });

    it('quien entra con teléfono agrega su correo si nadie más lo usa', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(null);

      await service.updateMyContact(phoneLogin, { email: 'juana@gmail.com' });

      expect(mockUserRepo.updateContactInfo).toHaveBeenCalledWith(
        'user-1',
        expect.objectContaining({ email: 'juana@gmail.com' }),
      );
    });

    it('un correo de otra cuenta se rechaza sin decir de quién es', async () => {
      mockUserRepo.findByEmail.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'someone-else'),
      );

      const attempt = service.updateMyContact(phoneLogin, {
        email: 'ajeno@gmail.com',
      });
      await expect(attempt).rejects.toThrow(ConflictException);
      await expect(attempt).rejects.toThrow(
        'Ese correo ya está en uso en otra cuenta.',
      );
    });

    it('sin cambios devuelve la ficha y no escribe nada', async () => {
      const result = await service.updateMyContact(emailLogin, {
        email: 'Juana@gmail.com',
        phone: '70011122',
      });

      expect(result.id).toBe('patient-1');
      expect(mockPatientRepo.updatePatient).not.toHaveBeenCalled();
    });
  });

  describe('findMyToothProcedures (CLI-102)', () => {
    it('trae los procedimientos de la ficha del usuario autenticado', async () => {
      const patient = fakePatient();
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(patient);
      mockPatientRepo.findToothProcedures.mockResolvedValue(['proc']);

      await expect(
        service.findMyToothProcedures(PATIENT_AUTH_ID),
      ).resolves.toEqual(['proc']);
      expect(mockPatientRepo.findToothProcedures).toHaveBeenCalledWith(
        patient.id,
      );
    });

    it('responde 404 si el usuario todavía no tiene ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(null);

      await expect(
        service.findMyToothProcedures(PATIENT_AUTH_ID),
      ).rejects.toThrow(NotFoundException);
      expect(mockPatientRepo.findToothProcedures).not.toHaveBeenCalled();
    });
  });

  // CLI-213
  describe('findMyClinicalRecord', () => {
    function withPatient() {
      const patient = fakePatient();
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(patient);
      mockPatientRepo.findMedicalHistory.mockResolvedValue('history');
      mockPatientRepo.findHygieneHabits.mockResolvedValue('hygiene');
      mockPatientRepo.findFirstClinicalExam.mockResolvedValue('exam');
      mockPatientRepo.findDentalExam.mockResolvedValue('diagnosis');
      return patient;
    }

    it('junta la ficha, antecedentes, higiene, primer examen y el primer diagnóstico', async () => {
      const patient = withPatient();
      mockPatientRepo.findDentalExamVersions.mockResolvedValue([
        { id: 'v3', version: 3, kind: 'diagnosis' },
        { id: 'v2', version: 2, kind: 'correction' },
        { id: 'v1', version: 1, kind: 'correction' },
        { id: 'v0', version: 0, kind: 'diagnosis' },
      ]);

      await expect(
        service.findMyClinicalRecord(PATIENT_AUTH_ID),
      ).resolves.toEqual({
        patient,
        medicalHistory: 'history',
        hygieneHabits: 'hygiene',
        clinicalExam: 'exam',
        initialDiagnosis: 'diagnosis',
      });
      for (const fn of [
        mockPatientRepo.findMedicalHistory,
        mockPatientRepo.findHygieneHabits,
        mockPatientRepo.findFirstClinicalExam,
        mockPatientRepo.findDentalExamVersions,
      ]) {
        expect(fn).toHaveBeenCalledWith(patient.id);
      }
      expect(mockPatientRepo.findDentalExam).toHaveBeenCalledWith(
        patient.id,
        'v0',
      );
    });

    it('si ninguna versión es "diagnosis", toma la primera que exista', async () => {
      const patient = withPatient();
      mockPatientRepo.findDentalExamVersions.mockResolvedValue([
        { id: 'v2', version: 2, kind: 'correction' },
        { id: 'v1', version: 1, kind: 'correction' },
      ]);

      await service.findMyClinicalRecord(PATIENT_AUTH_ID);

      expect(mockPatientRepo.findDentalExam).toHaveBeenCalledWith(
        patient.id,
        'v1',
      );
    });

    it('sin exámenes dentales el diagnóstico inicial es null', async () => {
      withPatient();
      mockPatientRepo.findDentalExamVersions.mockResolvedValue([]);

      await expect(
        service.findMyClinicalRecord(PATIENT_AUTH_ID),
      ).resolves.toMatchObject({ initialDiagnosis: null });
      expect(mockPatientRepo.findDentalExam).not.toHaveBeenCalled();
    });

    it('responde 404 si el usuario todavía no tiene ficha', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(null);

      await expect(
        service.findMyClinicalRecord(PATIENT_AUTH_ID),
      ).rejects.toThrow(NotFoundException);
      expect(mockPatientRepo.findMedicalHistory).not.toHaveBeenCalled();
    });
  });

  describe('findInitialClinicalRecord (para el asistente)', () => {
    it('arma la misma historia inicial a partir del id de la ficha, sin pasar por la sesión', async () => {
      const patient = fakePatient();
      mockPatientRepo.findPatientById.mockResolvedValue(patient);
      mockPatientRepo.findMedicalHistory.mockResolvedValue('history');
      mockPatientRepo.findHygieneHabits.mockResolvedValue('hygiene');
      mockPatientRepo.findFirstClinicalExam.mockResolvedValue('exam');
      mockPatientRepo.findDentalExam.mockResolvedValue('diagnosis');
      mockPatientRepo.findDentalExamVersions.mockResolvedValue([
        { id: 'v1', version: 1, kind: 'correction' },
        { id: 'v0', version: 0, kind: 'diagnosis' },
      ]);

      await expect(
        service.findInitialClinicalRecord(patient.id),
      ).resolves.toEqual({
        patient,
        medicalHistory: 'history',
        hygieneHabits: 'hygiene',
        clinicalExam: 'exam',
        initialDiagnosis: 'diagnosis',
      });
      expect(mockPatientRepo.findPatientById).toHaveBeenCalledWith(patient.id);
      expect(mockPatientRepo.findDentalExam).toHaveBeenCalledWith(
        patient.id,
        'v0',
      );
      expect(mockUserRepo.findByAuthUserId).not.toHaveBeenCalled();
    });

    it('responde 404 si esa ficha no existe', async () => {
      mockPatientRepo.findPatientById.mockResolvedValue(null);

      await expect(
        service.findInitialClinicalRecord('no-existe'),
      ).rejects.toThrow(NotFoundException);
      expect(mockPatientRepo.findMedicalHistory).not.toHaveBeenCalled();
    });
  });

  describe('findMyPatientStatus', () => {
    it('sin usuario en la base: no existe', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(
        service.findMyPatientStatus(PATIENT_AUTH_ID),
      ).resolves.toEqual({ exists: false, patient: null });
      expect(mockPatientRepo.findByUserId).not.toHaveBeenCalled();
    });

    it('con usuario pero sin ficha: no existe', async () => {
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(null);

      await expect(
        service.findMyPatientStatus(PATIENT_AUTH_ID),
      ).resolves.toEqual({ exists: false, patient: null });
    });

    it('con ficha: existe y la devuelve', async () => {
      const patient = fakePatient();
      mockUserRepo.findByAuthUserId.mockResolvedValue(
        makeAppUser(UserRole.PATIENT, 'user-1'),
      );
      mockPatientRepo.findByUserId.mockResolvedValue(patient);

      await expect(
        service.findMyPatientStatus(PATIENT_AUTH_ID),
      ).resolves.toEqual({ exists: true, patient });
    });
  });
});
