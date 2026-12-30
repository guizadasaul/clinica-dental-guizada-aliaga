import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AuthService } from './auth.service';
import { UserRepository } from '../domain/UserRepository';
import { User } from '../domain/User';
import { UserRole } from '../domain/value-objects/UserRole';
import { AuthenticatedUser } from '../domain/AuthenticatedUser';
import { InvitedAccountService } from './invited-account.service';
import { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';
import { EmailSender } from '../../patient-invites/domain/EmailSender';

const AUTH_USER_ID = '11111111-1111-4111-8111-111111111111';

const mockUser = new User(
  'uuid-1',
  AUTH_USER_ID,
  'test@example.com',
  UserRole.PATIENT,
  'Test User',
  null,
  null,
  true,
  new Date(),
  new Date(),
);

const mockRepo = {
  upsertByAuthUserId: jest.fn(),
  findByAuthUserId: jest.fn(),
  findByEmail: jest.fn(),
  markGuideSeen: jest.fn(),
};

const mockInvitedAccounts = { linkLogin: jest.fn() };

const mockSupabaseAdminService = {
  createEmailConfirmation: jest.fn(),
  createRecoveryLink: jest.fn(),
};

const mockEmailSender = {
  sendInviteEmail: jest.fn(),
  sendAccountEmail: jest.fn(),
};

const authUser: AuthenticatedUser = {
  uid: AUTH_USER_ID,
  email: 'test@example.com',
  phone: null,
  displayName: 'Test User',
  photoUrl: null,
};

describe('AuthService', () => {
  let service: AuthService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserRepository, useValue: mockRepo },
        { provide: InvitedAccountService, useValue: mockInvitedAccounts },
        { provide: SupabaseAdminService, useValue: mockSupabaseAdminService },
        { provide: EmailSender, useValue: mockEmailSender },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  describe('syncUser', () => {
    it('updates and returns the user when a row already exists for this identity', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(mockUser);
      mockRepo.upsertByAuthUserId.mockResolvedValue(mockUser);

      const result = await service.syncUser(authUser);

      expect(result).toBe(mockUser);
      expect(mockRepo.findByAuthUserId).toHaveBeenCalledWith(AUTH_USER_ID);
      expect(mockRepo.upsertByAuthUserId).toHaveBeenCalledWith({
        authUserId: AUTH_USER_ID,
        email: 'test@example.com',
        displayName: 'Test User',
        photoUrl: null,
      });
    });

    // CLI-184: un paciente eliminado (o un doctor dado de baja) no entra.
    it('rechaza con 403 a una cuenta dada de baja y no la toca', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue({
        ...mockUser,
        isActive: false,
      });

      await expect(service.syncUser(authUser)).rejects.toThrow(
        'Tu cuenta fue dada de baja.',
      );
      expect(mockRepo.upsertByAuthUserId).not.toHaveBeenCalled();
    });

    it('does not create a row and throws NotFoundException for a brand-new login with no invite', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(service.syncUser(authUser)).rejects.toThrow(
        NotFoundException,
      );
      expect(mockRepo.upsertByAuthUserId).not.toHaveBeenCalled();
    });

    it('should propagate repository errors', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(mockUser);
      mockRepo.upsertByAuthUserId.mockRejectedValue(new Error('DB error'));

      await expect(service.syncUser(authUser)).rejects.toThrow('DB error');
    });

    it('con un link de registro, une la sesión a la ficha y no hace nada más', async () => {
      mockInvitedAccounts.linkLogin.mockResolvedValue(mockUser);

      const result = await service.syncUser(authUser, 'invite-token');

      expect(mockInvitedAccounts.linkLogin).toHaveBeenCalledWith(
        authUser,
        'invite-token',
      );
      expect(result).toBe(mockUser);
      expect(mockRepo.upsertByAuthUserId).not.toHaveBeenCalled();
    });

    it('un link vencido o ya usado no impide entrar a quien ya tiene cuenta', async () => {
      mockInvitedAccounts.linkLogin.mockResolvedValue(null);
      mockRepo.findByAuthUserId.mockResolvedValue(mockUser);
      mockRepo.upsertByAuthUserId.mockResolvedValue(mockUser);

      await expect(service.syncUser(authUser, 'viejo')).resolves.toBe(mockUser);
    });

    it('un link vencido, sin cuenta: 404', async () => {
      mockInvitedAccounts.linkLogin.mockResolvedValue(null);
      mockRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(service.syncUser(authUser, 'viejo')).rejects.toThrow(
        NotFoundException,
      );
    });

    // Antes se tragaba cualquier error y entraba a la cuenta de otra persona.
    it('si esa cuenta ya es de otra persona, lo dice y no entra', async () => {
      mockInvitedAccounts.linkLogin.mockRejectedValue(new ConflictException());

      await expect(service.syncUser(authUser, 'tok')).rejects.toThrow(
        ConflictException,
      );
      expect(mockRepo.upsertByAuthUserId).not.toHaveBeenCalled();
    });

    it('threads the phone from the JWT through to upsertByAuthUserId when present', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(mockUser);
      mockRepo.upsertByAuthUserId.mockResolvedValue(mockUser);

      await service.syncUser({ ...authUser, phone: '+59171234567' });

      expect(mockRepo.upsertByAuthUserId).toHaveBeenCalledWith({
        authUserId: AUTH_USER_ID,
        email: 'test@example.com',
        phone: '+59171234567',
        displayName: 'Test User',
        photoUrl: null,
      });
    });
  });

  it('markGuideSeen lo anota en la persona de la sesión', async () => {
    mockRepo.findByAuthUserId.mockResolvedValue(mockUser);

    await service.markGuideSeen(AUTH_USER_ID);

    expect(mockRepo.markGuideSeen).toHaveBeenCalledWith(mockUser.id);
  });

  describe('getCurrentUser', () => {
    it('should return the user when found', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(mockUser);

      const result = await service.getCurrentUser(AUTH_USER_ID);

      expect(result).toBe(mockUser);
      expect(mockRepo.findByAuthUserId).toHaveBeenCalledWith(AUTH_USER_ID);
    });

    it('rechaza con 403 a una cuenta dada de baja (CLI-184)', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue({
        ...mockUser,
        isActive: false,
      });

      await expect(service.getCurrentUser(AUTH_USER_ID)).rejects.toThrow(
        'Tu cuenta fue dada de baja.',
      );
    });

    it('should throw NotFoundException when user does not exist', async () => {
      mockRepo.findByAuthUserId.mockResolvedValue(null);

      await expect(service.getCurrentUser('nonexistent')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('should propagate repository errors', async () => {
      mockRepo.findByAuthUserId.mockRejectedValue(new Error('DB error'));

      await expect(service.getCurrentUser('uid')).rejects.toThrow('DB error');
    });
  });

  describe('resendEmailConfirmation (CLI-242)', () => {
    it('reenvía solo a una cuenta vinculada que todavía no confirmó', async () => {
      mockRepo.findByEmail.mockResolvedValue(mockUser);
      mockSupabaseAdminService.createEmailConfirmation.mockResolvedValue({
        email: 'test@example.com',
        hashedToken: 'hash-9',
      });

      await service.resendEmailConfirmation('test@example.com');

      expect(
        mockSupabaseAdminService.createEmailConfirmation,
      ).toHaveBeenCalledWith(AUTH_USER_ID);
      expect(mockEmailSender.sendAccountEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'test@example.com',
          kind: 'confirm_email',
          actionUrl: expect.stringContaining('token_hash=hash-9') as unknown,
        }),
      );
    });

    it('no hace nada si el correo no tiene cuenta o ya está confirmada', async () => {
      mockRepo.findByEmail.mockResolvedValueOnce(null);
      await service.resendEmailConfirmation('nadie@example.com');

      mockRepo.findByEmail.mockResolvedValueOnce(mockUser);
      mockSupabaseAdminService.createEmailConfirmation.mockResolvedValueOnce(
        null,
      );
      await service.resendEmailConfirmation('test@example.com');

      expect(mockEmailSender.sendAccountEmail).not.toHaveBeenCalled();
    });
  });

  describe('requestPasswordRecovery (CLI-243)', () => {
    beforeEach(() => {
      process.env['FRONTEND_URL'] = 'https://app.example.com';
    });

    it('manda el link de recuperación por correo con token_hash', async () => {
      mockSupabaseAdminService.createRecoveryLink.mockResolvedValue('hash-r');
      mockRepo.findByEmail.mockResolvedValue(mockUser);

      await service.requestPasswordRecovery('test@example.com');

      expect(mockEmailSender.sendAccountEmail).toHaveBeenCalledWith({
        to: 'test@example.com',
        displayName: 'Test User',
        actionUrl:
          'https://app.example.com/auth/reset-password?token_hash=hash-r&type=recovery',
        kind: 'reset_password',
      });
    });

    it('sin cuenta con ese correo no manda nada y no lanza', async () => {
      mockSupabaseAdminService.createRecoveryLink.mockResolvedValue(null);

      await expect(
        service.requestPasswordRecovery('nadie@example.com'),
      ).resolves.toBeUndefined();
      expect(mockEmailSender.sendAccountEmail).not.toHaveBeenCalled();
    });

    it('si falla Supabase o Resend, responde igual y lo deja en el log', async () => {
      mockSupabaseAdminService.createRecoveryLink.mockRejectedValue(
        new Error('caído'),
      );
      const logged = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.requestPasswordRecovery('test@example.com'),
      ).resolves.toBeUndefined();
      expect(logged).toHaveBeenCalled();
    });
  });
});
