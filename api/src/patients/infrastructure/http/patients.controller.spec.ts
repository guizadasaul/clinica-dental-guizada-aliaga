import { PatientsController } from './patients.controller';
import { ROLES_KEY } from '../../../auth/infrastructure/roles.decorator';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { PatientsService } from '../../application/patients.service';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser';
import type { User } from '../../../auth/domain/User';
import type { CreatePatientDto } from './dto/create-patient.dto';
import type { CreateMedicalHistoryDto } from './dto/create-medical-history.dto';
import type { CreateHygieneHabitsDto } from './dto/create-hygiene-habits.dto';
import type { CreateClinicalExamDto } from './dto/create-clinical-exam.dto';

const DOCTOR = { uid: 'doctor-auth-1' } as AuthenticatedUser;
const PATIENT_ID = 'patient-1';

describe('PatientsController', () => {
  const mockService = {
    findAll: jest.fn(),
    findOneWithUser: jest.fn(),
    updateMyContact: jest.fn(),
    findRecentlyTreatedIds: jest.fn(),
    findBriefs: jest.fn(),
    findMyPatient: jest.fn(),
    findMyPatientStatus: jest.fn(),
    findMyToothProcedures: jest.fn(),
    findMyClinicalRecord: jest.fn(),
    findFieldOptions: jest.fn(),
    createPatient: jest.fn(),
    updatePatient: jest.fn(),
    upsertMedicalHistory: jest.fn(),
    findMedicalHistory: jest.fn(),
    upsertHygieneHabits: jest.fn(),
    findHygieneHabits: jest.fn(),
    createClinicalExam: jest.fn(),
    findLatestClinicalExam: jest.fn(),
    findOdontogramEntries: jest.fn(),
    createOdontogramEntries: jest.fn(),
    findToothProcedures: jest.fn(),
    createDentalExam: jest.fn(),
    findDentalExamVersions: jest.fn(),
    findCurrentDentalExam: jest.fn(),
    findDentalExam: jest.fn(),
  };
  let controller: PatientsController;

  beforeEach(() => {
    jest.clearAllMocks();
    controller = new PatientsController(
      mockService as unknown as PatientsService,
    );
  });

  describe('lecturas que delegan tal cual', () => {
    it('findOne trae la ficha con su cuenta', async () => {
      mockService.findOneWithUser.mockResolvedValue({ userId: 'u' });

      await expect(controller.findOne(PATIENT_ID)).resolves.toEqual({
        userId: 'u',
      });
      expect(mockService.findOneWithUser).toHaveBeenCalledWith(PATIENT_ID);
    });

    it('updateMyContact pasa la sesión y solo teléfono y correo', async () => {
      const me = { uid: 'patient-auth-1', email: null } as AuthenticatedUser;
      mockService.updateMyContact.mockResolvedValue({ id: PATIENT_ID });

      await controller.updateMyContact(me, {
        phone: '+59171234567',
        email: 'ana@example.com',
      });
      expect(mockService.updateMyContact).toHaveBeenCalledWith(me, {
        phone: '+59171234567',
        email: 'ana@example.com',
      });
    });

    it('findAll filtra por el doctorId del query', async () => {
      mockService.findAll.mockResolvedValue(['p']);

      await expect(
        controller.findAll({ doctorId: 'doctor-1' }),
      ).resolves.toEqual(['p']);
      expect(mockService.findAll).toHaveBeenCalledWith('doctor-1');
    });

    it('recently-treated usa el id del doctor y acota el límite entre 1 y 20 (CLI-266)', async () => {
      const doctor = { id: 'doctor-1' } as User;
      mockService.findRecentlyTreatedIds.mockResolvedValue(['p2', 'p1']);

      await expect(controller.findRecentlyTreated(doctor, 8)).resolves.toEqual([
        'p2',
        'p1',
      ]);
      await controller.findRecentlyTreated(doctor, 500);
      await controller.findRecentlyTreated(doctor, 0);

      expect(mockService.findRecentlyTreatedIds.mock.calls).toEqual([
        ['doctor-1', 8],
        ['doctor-1', 20],
        ['doctor-1', 1],
      ]);
    });

    it('briefs pasa los ids del query y devuelve los resúmenes tal cual', async () => {
      const briefs = [{ patientId: 'p1' }, { patientId: 'p2' }];
      mockService.findBriefs.mockResolvedValue(briefs);

      await expect(controller.findBriefs({ ids: ['p1', 'p2'] })).resolves.toBe(
        briefs,
      );
      expect(mockService.findBriefs).toHaveBeenCalledWith(['p1', 'p2']);
    });

    it('briefs es solo para odontólogos', () => {
      const handler = Reflect.get(
        PatientsController.prototype,
        'findBriefs',
      ) as object;

      expect(Reflect.getMetadata(ROLES_KEY, handler)).toEqual([
        UserRole.ODONTOLOGIST,
      ]);
    });

    it('briefs se declara antes que :id, para que "briefs" no se lea como un id', () => {
      const handlers = Object.getOwnPropertyNames(PatientsController.prototype);

      expect(handlers.indexOf('findBriefs')).toBeGreaterThan(-1);
      expect(handlers.indexOf('findBriefs')).toBeLessThan(
        handlers.indexOf('findOne'),
      );
    });

    it('me y me/status usan el uid del usuario autenticado', async () => {
      await controller.getMyPatient(DOCTOR);
      await controller.getMyPatientStatus(DOCTOR);

      expect(mockService.findMyPatient).toHaveBeenCalledWith('doctor-auth-1');
      expect(mockService.findMyPatientStatus).toHaveBeenCalledWith(
        'doctor-auth-1',
      );
    });

    it('field-options devuelve los lugares, zonas y ciudades ya usados (CLI-178)', async () => {
      const options = { birthPlaces: ['Cochabamba'], zonas: [], ciudades: [] };
      mockService.findFieldOptions.mockResolvedValue(options);

      await expect(controller.findFieldOptions()).resolves.toBe(options);
    });

    it('me/tooth-procedures resuelve la ficha por el uid de la sesión (CLI-102)', async () => {
      mockService.findMyToothProcedures.mockResolvedValue(['proc']);

      await expect(controller.findMyToothProcedures(DOCTOR)).resolves.toEqual([
        'proc',
      ]);
      expect(mockService.findMyToothProcedures).toHaveBeenCalledWith(
        'doctor-auth-1',
      );
    });

    it('me/clinical-record resuelve la ficha por el uid de la sesión (CLI-213)', async () => {
      mockService.findMyClinicalRecord.mockResolvedValue('record');

      await expect(controller.findMyClinicalRecord(DOCTOR)).resolves.toBe(
        'record',
      );
      expect(mockService.findMyClinicalRecord).toHaveBeenCalledWith(
        'doctor-auth-1',
      );
    });

    it.each([
      ['findMedicalHistory', 'findMedicalHistory'],
      ['findHygieneHabits', 'findHygieneHabits'],
      ['findLatestClinicalExam', 'findLatestClinicalExam'],
      ['findOdontogramEntries', 'findOdontogramEntries'],
      ['findToothProcedures', 'findToothProcedures'],
      ['findDentalExamVersions', 'findDentalExamVersions'],
      ['findCurrentDentalExam', 'findCurrentDentalExam'],
    ] as const)(
      '%s pasa el id del paciente',
      async (handler, serviceMethod) => {
        mockService[serviceMethod].mockResolvedValue('resultado');

        await expect(controller[handler](PATIENT_ID)).resolves.toBe(
          'resultado',
        );
        expect(mockService[serviceMethod]).toHaveBeenCalledWith(PATIENT_ID);
      },
    );

    it('findDentalExam pasa paciente y examen', async () => {
      await controller.findDentalExam(PATIENT_ID, 'exam-1');

      expect(mockService.findDentalExam).toHaveBeenCalledWith(
        PATIENT_ID,
        'exam-1',
      );
    });
  });

  describe('createPatient', () => {
    const DTO = {
      userId: 'user-1',
      firstName: 'Ana',
      lastNamePaternal: 'Pérez',
      lastNameMaternal: 'Rojas',
      birthDate: '1990-05-01',
      birthPlace: 'La Paz',
      sex: 'F',
      occupation: 'Ingeniera',
      address: 'Av. Arce 100',
      zona: 'Sopocachi',
      ciudad: 'La Paz',
      phone: '+59170000000',
      emergencyContactFirstName: 'Luis',
      emergencyContactLastName: 'Rojas',
      emergencyContactPhone: '+59171111111',
      emergencyContactRelationship: 'Hermano',
      consultationReason: 'Control',
      lastDentistVisit: '2025-01-10',
      lastVisitTreatment: 'Limpieza',
      familyHistory: 'Diabetes',
      documentType: 'ci',
      dni: '1234567-LP',
    } as CreatePatientDto;

    it('convierte las fechas y pasa el resto de los campos tal cual', async () => {
      await controller.createPatient(DOCTOR, DTO);

      expect(mockService.createPatient).toHaveBeenCalledWith(
        'doctor-auth-1',
        'user-1',
        {
          firstName: 'Ana',
          lastNamePaternal: 'Pérez',
          lastNameMaternal: 'Rojas',
          birthDate: new Date('1990-05-01'),
          birthPlace: 'La Paz',
          sex: 'F',
          occupation: 'Ingeniera',
          address: 'Av. Arce 100',
          zona: 'Sopocachi',
          ciudad: 'La Paz',
          phone: '+59170000000',
          emergencyContactFirstName: 'Luis',
          emergencyContactLastName: 'Rojas',
          emergencyContactPhone: '+59171111111',
          emergencyContactRelationship: 'Hermano',
          consultationReason: 'Control',
          lastDentistVisit: new Date('2025-01-10'),
          lastVisitTreatment: 'Limpieza',
          familyHistory: 'Diabetes',
          documentType: 'ci',
          dni: '1234567-LP',
        },
      );
    });

    it('deja lastDentistVisit sin definir si no vino', async () => {
      await controller.createPatient(DOCTOR, {
        ...DTO,
        lastDentistVisit: undefined,
      });

      const [, , data] = mockService.createPatient.mock.calls[0] as [
        string,
        string,
        { lastDentistVisit?: Date },
      ];
      expect(data.lastDentistVisit).toBeUndefined();
    });
  });

  describe('updatePatient', () => {
    it('convierte las fechas que vienen y pasa el email', async () => {
      await controller.updatePatient(PATIENT_ID, {
        firstName: 'Ana',
        birthDate: '1990-05-01',
        lastDentistVisit: '2025-01-10',
        email: 'ana@example.com',
      });

      expect(mockService.updatePatient).toHaveBeenCalledWith(
        PATIENT_ID,
        expect.objectContaining({
          firstName: 'Ana',
          birthDate: new Date('1990-05-01'),
          lastDentistVisit: new Date('2025-01-10'),
          email: 'ana@example.com',
        }),
      );
    });

    it('un PATCH parcial deja las fechas y los demás campos sin definir', async () => {
      await controller.updatePatient(PATIENT_ID, {
        occupation: 'Docente',
      });

      const [, data] = mockService.updatePatient.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(data.occupation).toBe('Docente');
      expect(data.birthDate).toBeUndefined();
      expect(data.lastDentistVisit).toBeUndefined();
      expect(data.firstName).toBeUndefined();
    });
  });

  describe('upsertMedicalHistory', () => {
    it('convierte las fechas de gestación y medicación (las condiciones ya no llevan fecha, CLI-176)', async () => {
      await controller.upsertMedicalHistory(PATIENT_ID, {
        conditions: [{ code: 'diabetes', notes: 'tipo 2' }, { code: 'asma' }],
        otherDiseases: 'Ninguna',
        gestationLmpDate: '2026-06-01',
        anesthesiaReactions: 'No',
        medications: [
          {
            drugName: 'Metformina',
            dose: '500 mg',
            frequency: 'c/12 h',
            startedAt: '2021-03-01',
          },
          { drugName: 'Ibuprofeno' },
        ],
      } as unknown as CreateMedicalHistoryDto);

      expect(mockService.upsertMedicalHistory).toHaveBeenCalledWith(
        PATIENT_ID,
        {
          conditions: [
            { code: 'diabetes', notes: 'tipo 2' },
            { code: 'asma', notes: undefined },
          ],
          otherDiseases: 'Ninguna',
          gestationLmpDate: new Date('2026-06-01'),
          anesthesiaReactions: 'No',
          medications: [
            {
              drugName: 'Metformina',
              dose: '500 mg',
              frequency: 'c/12 h',
              startedAt: new Date('2021-03-01'),
            },
            {
              drugName: 'Ibuprofeno',
              dose: undefined,
              frequency: undefined,
              startedAt: undefined,
            },
          ],
        },
      );
    });

    it('sin condiciones, medicación ni gestación los deja sin definir', async () => {
      await controller.upsertMedicalHistory(PATIENT_ID, {});

      expect(mockService.upsertMedicalHistory).toHaveBeenCalledWith(
        PATIENT_ID,
        {
          conditions: undefined,
          otherDiseases: undefined,
          gestationLmpDate: undefined,
          anesthesiaReactions: undefined,
          medications: undefined,
        },
      );
    });
  });

  it('upsertHygieneHabits pasa los hábitos', async () => {
    const dto = {
      usesToothbrush: true,
      brushingFrequency: 2,
      usesDentalFloss: false,
      usesToothpick: false,
      brushesTongue: true,
      usesMouthwash: false,
    } as unknown as CreateHygieneHabitsDto;

    await controller.upsertHygieneHabits(PATIENT_ID, dto);

    expect(mockService.upsertHygieneHabits).toHaveBeenCalledWith(
      PATIENT_ID,
      dto,
    );
  });

  it('createClinicalExam pasa los hallazgos del examen', async () => {
    const dto = {
      tartar: 'leve',
      saburra: 'no',
      bacterialPlaque: 'moderada',
      halitosis: 'no',
      occlusion: 'normal',
    } as unknown as CreateClinicalExamDto;

    await controller.createClinicalExam(PATIENT_ID, dto);

    expect(mockService.createClinicalExam).toHaveBeenCalledWith(
      PATIENT_ID,
      dto,
    );
  });

  it('createOdontogramEntries mapea cada entry', async () => {
    const entry = {
      toothNumber: 11,
      toothType: 'permanent',
      toothCondition: 'caries',
      diagnosisDescription: 'Caries oclusal',
      treatmentId: 'treatment-1',
      customPrice: 150,
      notes: 'revisar',
    };

    await controller.createOdontogramEntries(PATIENT_ID, {
      entries: [entry],
    });

    expect(mockService.createOdontogramEntries).toHaveBeenCalledWith(
      PATIENT_ID,
      [entry],
    );
  });

  it('createDentalExam mapea los hallazgos, el tipo y el motivo', async () => {
    const finding = {
      diagnosisCode: 'caries',
      toothNumbers: [16, 17],
      modifierValue: 'M',
      description: 'Caries interproximal',
      xrayRequested: true,
      notes: 'urgente',
    };

    await controller.createDentalExam(PATIENT_ID, DOCTOR, {
      findings: [finding],
      kind: 'diagnosis',
      changeReason: 'Nuevo control',
      notes: 'general',
    });

    expect(mockService.createDentalExam).toHaveBeenCalledWith(
      PATIENT_ID,
      'doctor-auth-1',
      {
        findings: [finding],
        kind: 'diagnosis',
        changeReason: 'Nuevo control',
        notes: 'general',
      },
    );
  });
});
