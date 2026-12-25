import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AdminDoctorsService } from './admin-doctors.service';
import { AdminDoctorRepository } from '../domain/AdminDoctorRepository';
import { PatientInvitesService } from '../../patient-invites/application/patient-invites.service';
import type { AdminDoctorDetail } from '../domain/AdminDoctor';
import { AccountPhoneService } from '../../auth/application/account-phone.service';
import { UserRepository } from '../../auth/domain/UserRepository';
import { SupabaseAdminService } from '../../auth/infrastructure/SupabaseAdminService';

const mockAdminDoctorRepo = {
  findAll: jest.fn(),
  findById: jest.fn(),
  countAssignedPatients: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  deactivate: jest.fn(),
  reactivate: jest.fn(),
};

const mockPatientInvitesService = {
  createInviteForUser: jest.fn(),
};

const mockUserRepo = {
  findById: jest.fn(),
  findPhoneOwner: jest.fn(),
  findInactiveAccountsByPhone: jest.fn(),
};

const mockSupabase = {
  setConfirmedPhone: jest.fn(),
  hasEmailLogin: jest.fn(),
  releasePhone: jest.fn(),
};

const DOCTOR: AdminDoctorDetail = {
  id: 'doctor-1',
  displayName: 'Juan Perez',
  firstName: 'Juan',
  lastNamePaternal: 'Perez',
  lastNameMaternal: null,
  registrationStatus: 'pending',
  email: 'juan@example.com',
  phone: '+59170011122',
  specialty: 'Ortodoncia',
  bio: null,
  photoUrl: null,
  displayOrder: 0,
  isBookable: true,
  isActive: true,
  color: '#2563eb',
  scheduleBlocks: [],
};

describe('AdminDoctorsService', () => {
  let service: AdminDoctorsService;

  beforeEach(async () => {
    jest.clearAllMocks();
    mockUserRepo.findPhoneOwner.mockResolvedValue(null);
    mockUserRepo.findInactiveAccountsByPhone.mockResolvedValue([]);
    mockUserRepo.findById.mockResolvedValue({
      authUserId: 'auth-1',
      phone: '+59170011122',
    });
    mockSupabase.setConfirmedPhone.mockResolvedValue({ ok: true });
    mockSupabase.hasEmailLogin.mockResolvedValue(true);
    const module = await Test.createTestingModule({
      providers: [
        AdminDoctorsService,
        { provide: AdminDoctorRepository, useValue: mockAdminDoctorRepo },
        { provide: PatientInvitesService, useValue: mockPatientInvitesService },
        AccountPhoneService,
        { provide: UserRepository, useValue: mockUserRepo },
        { provide: SupabaseAdminService, useValue: mockSupabase },
      ],
    }).compile();
    service = module.get(AdminDoctorsService);
  });

  // Un número, una sola persona: igual para los doctores que para los pacientes.
  describe('teléfono del doctor', () => {
    const NEW_PHONE = '+59170099988';

    beforeEach(() => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);
      mockAdminDoctorRepo.update.mockResolvedValue(DOCTOR);
    });

    it('un número de otra persona se rechaza al crear, sin guardar nada', async () => {
      mockUserRepo.findPhoneOwner.mockResolvedValue({
        id: 'u-1',
        name: 'Carla Cruz',
      });

      await expect(
        service.createDoctor({ ...DOCTOR, displayOrder: null }),
      ).rejects.toThrow('Ese teléfono ya es de Carla Cruz');
      expect(mockAdminDoctorRepo.create).not.toHaveBeenCalled();
    });

    it('al cambiarlo queda habilitado para iniciar sesión', async () => {
      await service.updateDoctor('doctor-1', { phone: NEW_PHONE });

      expect(mockSupabase.setConfirmedPhone).toHaveBeenCalledWith(
        'auth-1',
        NEW_PHONE,
      );
      expect(mockAdminDoctorRepo.update).toHaveBeenCalledWith('doctor-1', {
        phone: NEW_PHONE,
      });
    });

    it('el mismo número escrito de otra forma no toca la cuenta', async () => {
      await service.updateDoctor('doctor-1', { phone: '70011122' });

      expect(mockSupabase.setConfirmedPhone).not.toHaveBeenCalled();
    });

    it('al propio doctor también se le dice de quién es el número: ve todas las fichas', async () => {
      mockUserRepo.findPhoneOwner.mockResolvedValue({
        id: 'u-1',
        name: 'Carla Cruz',
      });

      await expect(
        service.updateDoctor('doctor-1', { phone: NEW_PHONE }, 'self'),
      ).rejects.toThrow('Ese teléfono ya es de Carla Cruz.');
      expect(mockAdminDoctorRepo.update).not.toHaveBeenCalled();
    });

    it('si entra solo con su teléfono, se lo cambia el administrador', async () => {
      mockSupabase.hasEmailLogin.mockResolvedValue(false);

      await expect(
        service.updateDoctor('doctor-1', { phone: NEW_PHONE }, 'self'),
      ).rejects.toThrow('Pídeselo al administrador');
      await expect(
        service.updateDoctor('doctor-1', { phone: NEW_PHONE }),
      ).resolves.toBe(DOCTOR);
      await expect(
        service.updateDoctor('doctor-1', { phone: null }),
      ).rejects.toThrow('no se puede quitar');
    });

    it('si Supabase falla y es su única entrada, no se guarda a medias', async () => {
      mockSupabase.hasEmailLogin.mockResolvedValue(false);
      mockSupabase.setConfirmedPhone.mockResolvedValue({
        ok: false,
        reason: 'unknown',
      });

      await expect(
        service.updateDoctor('doctor-1', { phone: NEW_PHONE }),
      ).rejects.toThrow('Prueba de nuevo en un momento');
      expect(mockAdminDoctorRepo.update).not.toHaveBeenCalled();
    });

    it('al quitarlo, el número queda libre para otra cuenta', async () => {
      await service.updateDoctor('doctor-1', { phone: null });

      expect(mockSupabase.releasePhone).toHaveBeenCalledWith(
        'auth-1',
        '+59170011122',
      );
    });
  });

  describe('findAll', () => {
    it('delegates to the repository', async () => {
      mockAdminDoctorRepo.findAll.mockResolvedValue([DOCTOR]);

      const result = await service.findAll();

      expect(result).toEqual([DOCTOR]);
    });
  });

  describe('countAssignedPatients', () => {
    it('devuelve el conteo del repositorio tal cual', async () => {
      mockAdminDoctorRepo.countAssignedPatients.mockResolvedValue({
        'doctor-1': 7,
      });

      await expect(service.countAssignedPatients()).resolves.toEqual({
        'doctor-1': 7,
      });
    });
  });

  describe('findById', () => {
    it('throws NotFoundException when the repository returns null', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(null);

      await expect(service.findById('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the doctor on the happy path', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);

      expect(await service.findById('doctor-1')).toEqual(DOCTOR);
    });
  });

  describe('createDoctor', () => {
    const CREATE_DATA = {
      displayName: 'Juan Perez',
      firstName: 'Juan',
      lastNamePaternal: 'Perez',
      lastNameMaternal: null,
      email: 'juan@example.com',
      phone: '+59170011122',
      specialty: 'Ortodoncia',
      bio: null,
      photoUrl: null,
      displayOrder: null,
      scheduleBlocks: [],
    };

    it('only creates the doctor: it never sends an invitation by itself (CLI-77)', async () => {
      mockAdminDoctorRepo.create.mockResolvedValue(DOCTOR);

      const result = await service.createDoctor(CREATE_DATA);

      expect(mockAdminDoctorRepo.create).toHaveBeenCalledWith(CREATE_DATA);
      expect(
        mockPatientInvitesService.createInviteForUser,
      ).not.toHaveBeenCalled();
      expect(result).toEqual({ doctor: DOCTOR });
    });

    it('propagates a repository failure (e.g. duplicate email) untouched', async () => {
      mockAdminDoctorRepo.create.mockRejectedValue(new Error('email en uso'));

      await expect(service.createDoctor(CREATE_DATA)).rejects.toThrow(
        'email en uso',
      );
    });
  });

  describe('inviteDoctor', () => {
    it('sends the invite for the requested channel with the public name and the contact data of the doctor, tagged kind=doctor', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);
      mockPatientInvitesService.createInviteForUser.mockResolvedValue({
        whatsappUrl: 'https://wa.me/59170011122?text=hola',
      });

      const result = await service.inviteDoctor('doctor-1', 'whatsapp');

      expect(
        mockPatientInvitesService.createInviteForUser,
      ).toHaveBeenCalledWith(
        'doctor-1',
        'whatsapp',
        {
          fullName: 'Juan Perez',
          phone: '+59170011122',
          email: 'juan@example.com',
        },
        'doctor',
      );
      expect(result).toEqual({
        whatsappUrl: 'https://wa.me/59170011122?text=hola',
      });
    });

    it('throws NotFoundException when the doctor does not exist', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(null);

      await expect(service.inviteDoctor('missing', 'email')).rejects.toThrow(
        NotFoundException,
      );
      expect(
        mockPatientInvitesService.createInviteForUser,
      ).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the doctor already redeemed an invitation (already registered)', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        registrationStatus: 'active',
      });

      await expect(service.inviteDoctor('doctor-1', 'email')).rejects.toThrow(
        ConflictException,
      );
      expect(
        mockPatientInvitesService.createInviteForUser,
      ).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the doctor was deactivated', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        isActive: false,
      });

      await expect(service.inviteDoctor('doctor-1', 'email')).rejects.toThrow(
        ConflictException,
      );
      expect(
        mockPatientInvitesService.createInviteForUser,
      ).not.toHaveBeenCalled();
    });

    it('falls back to an empty name when the doctor has no public name yet', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        displayName: null,
      });
      mockPatientInvitesService.createInviteForUser.mockResolvedValue({});

      await service.inviteDoctor('doctor-1', 'email');

      expect(
        mockPatientInvitesService.createInviteForUser,
      ).toHaveBeenCalledWith(
        'doctor-1',
        'email',
        expect.objectContaining({ fullName: '' }),
        'doctor',
      );
    });
  });

  describe('updateDoctor', () => {
    it('throws NotFoundException when the doctor does not exist', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(null);

      await expect(
        service.updateDoctor('missing', { displayName: 'X' }),
      ).rejects.toThrow(NotFoundException);
      expect(mockAdminDoctorRepo.update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when the repository update returns null', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);
      mockAdminDoctorRepo.update.mockResolvedValue(null);

      await expect(
        service.updateDoctor('doctor-1', { displayName: 'X' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException and does not update a deactivated doctor (CLI-198)', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        isActive: false,
        isBookable: false,
      });

      await expect(
        service.updateDoctor('doctor-1', { isBookable: true }),
      ).rejects.toThrow(new ConflictException('El doctor está dado de baja'));
      expect(mockAdminDoctorRepo.update).not.toHaveBeenCalled();
    });

    it('returns the updated doctor on the happy path', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);
      mockAdminDoctorRepo.update.mockResolvedValue(DOCTOR);

      const result = await service.updateDoctor('doctor-1', {
        specialty: 'Endodoncia',
      });

      expect(mockAdminDoctorRepo.update).toHaveBeenCalledWith('doctor-1', {
        specialty: 'Endodoncia',
      });
      expect(result).toEqual(DOCTOR);
    });
  });

  describe('reactivateDoctor (CLI-201)', () => {
    it('throws NotFoundException when the doctor does not exist', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(null);

      await expect(service.reactivateDoctor('missing')).rejects.toThrow(
        NotFoundException,
      );
      expect(mockAdminDoctorRepo.reactivate).not.toHaveBeenCalled();
    });

    it('throws ConflictException when the doctor is already active', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue(DOCTOR);

      await expect(service.reactivateDoctor('doctor-1')).rejects.toThrow(
        new ConflictException('El doctor ya está habilitado'),
      );
      expect(mockAdminDoctorRepo.reactivate).not.toHaveBeenCalled();
    });

    it('reactivates a deactivated doctor', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        isActive: false,
        isBookable: false,
      });
      mockAdminDoctorRepo.reactivate.mockResolvedValue(DOCTOR);

      expect(await service.reactivateDoctor('doctor-1')).toEqual(DOCTOR);
      expect(mockAdminDoctorRepo.reactivate).toHaveBeenCalledWith('doctor-1');
    });

    it('throws NotFoundException if the doctor disappears before reactivating', async () => {
      mockAdminDoctorRepo.findById.mockResolvedValue({
        ...DOCTOR,
        isActive: false,
      });
      mockAdminDoctorRepo.reactivate.mockResolvedValue(null);

      await expect(service.reactivateDoctor('doctor-1')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('deactivateDoctor', () => {
    it('throws NotFoundException when the repository returns null', async () => {
      mockAdminDoctorRepo.deactivate.mockResolvedValue(null);

      await expect(service.deactivateDoctor('missing')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('returns the deactivated doctor on the happy path', async () => {
      const deactivated = { ...DOCTOR, isBookable: false, isActive: false };
      mockAdminDoctorRepo.deactivate.mockResolvedValue(deactivated);

      expect(await service.deactivateDoctor('doctor-1')).toEqual(deactivated);
    });
  });
});
