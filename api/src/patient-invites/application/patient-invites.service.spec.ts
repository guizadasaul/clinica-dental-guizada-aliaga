import { ConflictException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PatientInvitesService } from './patient-invites.service';
import { PatientInviteRepository } from '../domain/PatientInviteRepository';
import { EmailSender } from '../domain/EmailSender';
import { SupabaseAdminService } from '../../auth/infrastructure/SupabaseAdminService';
import { INVITE_TTL_MINUTES, formatInviteTtl } from '../domain/PatientInvite';

const mockInviteRepo = {
  create: jest.fn(),
  invalidatePendingForUser: jest.fn(),
  findPatientContactInfo: jest.fn(),
  findTokenStatus: jest.fn(),
};

const mockEmailSender = {
  sendInviteEmail: jest.fn(),
};

const mockSupabase = { hasSignedIn: jest.fn() };

const CONTACT_WITH_BOTH = {
  userId: 'user-1',
  authUserId: null,
  fullName: 'Juana Perez',
  phone: '70011122',
  email: 'juana@example.com',
};

describe('PatientInvitesService', () => {
  let service: PatientInvitesService;

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      providers: [
        PatientInvitesService,
        { provide: PatientInviteRepository, useValue: mockInviteRepo },
        { provide: EmailSender, useValue: mockEmailSender },
        { provide: SupabaseAdminService, useValue: mockSupabase },
      ],
    }).compile();
    service = module.get(PatientInvitesService);
  });

  describe('createInvite', () => {
    it('throws NotFoundException when the patient does not exist', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(null);

      await expect(service.createInvite('missing', 'email')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws ConflictException for channel=email when the patient has no email on file', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue({
        ...CONTACT_WITH_BOTH,
        email: null,
      });

      await expect(service.createInvite('patient-1', 'email')).rejects.toThrow(
        ConflictException,
      );
      expect(mockInviteRepo.create).not.toHaveBeenCalled();
    });

    it('throws ConflictException for channel=whatsapp when the patient has no phone on file', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue({
        ...CONTACT_WITH_BOTH,
        phone: null,
      });

      await expect(
        service.createInvite('patient-1', 'whatsapp'),
      ).rejects.toThrow(ConflictException);
      expect(mockInviteRepo.create).not.toHaveBeenCalled();
    });

    it('creates the invite and sends an email on the happy path (channel=email)', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(
        CONTACT_WITH_BOTH,
      );
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInvite('patient-1', 'email');

      expect(mockInviteRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-1',
          patientId: 'patient-1',
          channel: 'email',
        }),
      );
      expect(mockEmailSender.sendInviteEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'juana@example.com',
          displayName: 'Juana Perez',
          kind: 'patient',
        }),
      );
      expect(result).toEqual({});
    });

    it('creates the invite and builds a wa.me URL on the happy path (channel=whatsapp), never sending from the backend', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(
        CONTACT_WITH_BOTH,
      );
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInvite('patient-1', 'whatsapp');

      expect(mockEmailSender.sendInviteEmail).not.toHaveBeenCalled();
      expect(result.whatsappUrl).toContain('https://wa.me/59170011122?text=');
      const text = new URL(result.whatsappUrl!).searchParams.get('text')!;
      // Lo primero que se lee en la lista de chats es para qué es el mensaje.
      expect(text.split('\n')[0]).toBe('*Completa tu registro*');
      expect(text).toContain('Hola, *Juana Perez*. Ya tienes tu ficha');
      expect(text).toContain('Toca aquí para registrarte:');
      expect(text).toContain('/registro/');
      expect(text).toContain('vence en 1 hora');
      // Nada de caracteres de 3+ bytes en UTF-8 (wa.me los corrompe).
      expect(text).not.toMatch(/[\u0800-\uFFFF]/);
    });

    it('keeps the country code of a foreign phone in the wa.me link (CLI-241)', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue({
        ...CONTACT_WITH_BOTH,
        phone: '+5491123456789',
      });
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInvite('patient-1', 'whatsapp');

      expect(result.whatsappUrl).toContain('https://wa.me/5491123456789?text=');
    });

    it('normalizes a phone that already has the country code without duplicating it', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue({
        ...CONTACT_WITH_BOTH,
        phone: '59170011122',
      });
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInvite('patient-1', 'whatsapp');

      expect(result.whatsappUrl).toContain('https://wa.me/59170011122?text=');
    });

    describe('la ficha ya tiene una cuenta', () => {
      beforeEach(() => {
        mockInviteRepo.findPatientContactInfo.mockResolvedValue({
          ...CONTACT_WITH_BOTH,
          authUserId: 'auth-1',
        });
        mockInviteRepo.create.mockResolvedValue({});
      });

      // Escribió mal su correo: nunca le llegó la confirmación.
      it('si nunca entró, se le puede mandar el registro de nuevo', async () => {
        mockSupabase.hasSignedIn.mockResolvedValue(false);

        await service.createInvite('patient-1', 'whatsapp');

        expect(mockInviteRepo.create).toHaveBeenCalled();
      });

      it('si ya entró, 409: le corresponde el link de contraseña', async () => {
        mockSupabase.hasSignedIn.mockResolvedValue(true);

        await expect(
          service.createInvite('patient-1', 'whatsapp'),
        ).rejects.toThrow('link para una contraseña nueva');
        expect(mockInviteRepo.create).not.toHaveBeenCalled();
      });

      it('si no se pudo averiguar, no lo impide', async () => {
        mockSupabase.hasSignedIn.mockResolvedValue(null);

        await service.createInvite('patient-1', 'whatsapp');

        expect(mockInviteRepo.create).toHaveBeenCalled();
      });
    });

    it('invalidates any pending invite for the user before creating the new one', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(
        CONTACT_WITH_BOTH,
      );
      mockInviteRepo.create.mockResolvedValue({});
      const callOrder: string[] = [];
      mockInviteRepo.invalidatePendingForUser.mockImplementation(() => {
        callOrder.push('invalidate');
        return Promise.resolve();
      });
      mockInviteRepo.create.mockImplementation(() => {
        callOrder.push('create');
        return Promise.resolve({});
      });

      await service.createInvite('patient-1', 'email');

      expect(mockInviteRepo.invalidatePendingForUser).toHaveBeenCalledWith(
        'user-1',
        expect.any(Date),
      );
      expect(callOrder).toEqual(['invalidate', 'create']);
    });

    it('stores only the hash of the raw token, never the raw token itself', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(
        CONTACT_WITH_BOTH,
      );
      mockInviteRepo.create.mockResolvedValue({});

      await service.createInvite('patient-1', 'email');

      const calls = mockInviteRepo.create.mock.calls as [
        { tokenHash: string },
      ][];
      const [[createArg]] = calls;
      expect(createArg.tokenHash).toMatch(/^[0-9a-f]{64}$/); // sha256 hex digest
    });

    it('expires the invite 24 hours from creation (CLI-255; before, 5 minutes)', async () => {
      mockInviteRepo.findPatientContactInfo.mockResolvedValue(
        CONTACT_WITH_BOTH,
      );
      mockInviteRepo.create.mockResolvedValue({});
      const before = Date.now();

      await service.createInvite('patient-1', 'email');

      const after = Date.now();
      const calls = mockInviteRepo.create.mock.calls as [{ expiresAt: Date }][];
      const [[createArg]] = calls;
      const ttlMs = createArg.expiresAt.getTime() - before;
      expect(ttlMs).toBeGreaterThanOrEqual(60 * 60 * 1000);
      expect(ttlMs).toBeLessThanOrEqual(60 * 60 * 1000 + (after - before));
    });
  });

  describe('createInviteForUser', () => {
    const DOCTOR_CONTACT = {
      authUserId: null,
      fullName: 'Dr. Juan Gomez',
      phone: null,
      email: 'juan.gomez@example.com',
    };

    it('creates the invite for the given userId (no patientId) and sends an email tagged kind=doctor', async () => {
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInviteForUser(
        'user-doctor-1',
        'email',
        DOCTOR_CONTACT,
        'doctor',
      );

      expect(mockInviteRepo.findPatientContactInfo).not.toHaveBeenCalled();
      expect(mockInviteRepo.invalidatePendingForUser).toHaveBeenCalledWith(
        'user-doctor-1',
        expect.any(Date),
      );
      expect(mockInviteRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: 'user-doctor-1',
          patientId: null,
          channel: 'email',
        }),
      );
      expect(mockEmailSender.sendInviteEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'juan.gomez@example.com',
          displayName: 'Dr. Juan Gomez',
          kind: 'doctor',
        }),
      );
      expect(result).toEqual({});
    });

    it('expires a doctor invite 24 hours from creation, the same as a patient one (CLI-255)', async () => {
      mockInviteRepo.create.mockResolvedValue({});
      const before = Date.now();

      await service.createInviteForUser(
        'user-doctor-1',
        'email',
        DOCTOR_CONTACT,
        'doctor',
      );

      const after = Date.now();
      const calls = mockInviteRepo.create.mock.calls as [{ expiresAt: Date }][];
      const [[createArg]] = calls;
      const ttlMs = createArg.expiresAt.getTime() - before;
      const expectedMs = 60 * 60 * 1000;
      expect(ttlMs).toBeGreaterThanOrEqual(expectedMs);
      expect(ttlMs).toBeLessThanOrEqual(expectedMs + (after - before));
    });

    it('builds a wa.me URL with the doctor copy (team invitation, no emojis) for channel=whatsapp', async () => {
      mockInviteRepo.create.mockResolvedValue({});

      const result = await service.createInviteForUser(
        'user-doctor-1',
        'whatsapp',
        { ...DOCTOR_CONTACT, phone: '70011122' },
        'doctor',
      );

      expect(mockEmailSender.sendInviteEmail).not.toHaveBeenCalled();
      const url = new URL(result.whatsappUrl!);
      expect(url.origin + url.pathname).toBe('https://wa.me/59170011122');
      const text = url.searchParams.get('text')!;
      expect(text).toContain('Dr. Juan Gomez');
      expect(text.startsWith('*Crea tu acceso al equipo*')).toBe(true);
      expect(text).toContain('Toca aquí para crear tu acceso:');
      expect(text).toContain('/equipo/');
      expect(text).toContain('vence en 1 hora');
      expect(text).not.toContain('minutos');
      // Nada de caracteres de 3+ bytes en UTF-8 (wa.me los corrompe).
      expect(text).not.toMatch(/[\u0800-\uFFFF]/);
    });

    it('un doctor que ya entró: 409', async () => {
      mockSupabase.hasSignedIn.mockResolvedValue(true);

      await expect(
        service.createInviteForUser(
          'user-doctor-1',
          'email',
          { ...DOCTOR_CONTACT, authUserId: 'auth-1' },
          'doctor',
        ),
      ).rejects.toThrow('El doctor ya tiene su cuenta');
    });

    it('throws ConflictException when the requested channel has no contact info', async () => {
      await expect(
        service.createInviteForUser(
          'user-doctor-1',
          'email',
          { ...DOCTOR_CONTACT, email: null },
          'doctor',
        ),
      ).rejects.toThrow(ConflictException);
      expect(mockInviteRepo.create).not.toHaveBeenCalled();
    });
  });

  describe('formatInviteTtl', () => {
    it('formats minutes and whole hours for the copy of the messages', () => {
      expect(formatInviteTtl(1)).toBe('1 minuto');
      expect(formatInviteTtl(5)).toBe('5 minutos');
      expect(formatInviteTtl(90)).toBe('90 minutos');
      expect(formatInviteTtl(60)).toBe('1 hora');
      expect(formatInviteTtl(48 * 60)).toBe('48 horas');
    });

    it('every invite lasts 1 hour, patient or doctor', () => {
      expect(INVITE_TTL_MINUTES.patient).toBe(60);
      expect(INVITE_TTL_MINUTES.doctor).toBe(60);
      expect(formatInviteTtl(INVITE_TTL_MINUTES.patient)).toBe('1 hora');
    });
  });

  it('close deja sin efecto todos los links de registro de esa persona', async () => {
    await service.close('user-1');

    expect(mockInviteRepo.invalidatePendingForUser).toHaveBeenCalledWith(
      'user-1',
      expect.any(Date),
    );
  });

  describe('checkStatus', () => {
    it('hashes the raw token, reads its status and never consumes it', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: true,
        kind: 'doctor',
        authUserId: null,
      });

      const result = await service.checkStatus('some-token');

      expect(result).toEqual({ valid: true, kind: 'doctor' });
      const [[hashArg]] = mockInviteRepo.findTokenStatus.mock.calls as [
        [string, Date],
      ][];
      expect(hashArg).toMatch(/^[0-9a-f]{64}$/); // sha256 hex, nunca el token crudo
      expect(hashArg).not.toBe('some-token');
      expect(mockInviteRepo.invalidatePendingForUser).not.toHaveBeenCalled();
    });

    it('un link vigente deja de servir apenas la persona entra a su cuenta', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: true,
        kind: 'patient',
        userId: 'user-1',
        authUserId: 'auth-1',
        phone: '+59175550198',
      });
      mockSupabase.hasSignedIn.mockResolvedValue(true);

      expect(await service.checkStatus('tok')).toEqual({
        valid: false,
        kind: 'patient',
      });
    });

    it('keeps the kind of an expired or used token, so the landing can say who to ask for a new link', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: false,
        kind: 'doctor',
      });

      expect(await service.checkStatus('expired')).toEqual({
        valid: false,
        kind: 'doctor',
      });
    });

    it('answers only { valid: false } for a token that does not exist, without revealing anything else', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue(null);

      expect(await service.checkStatus('unknown')).toEqual({ valid: false });
    });

    // CLI-144: la landing dice con qué número registrarse, sin exponerlo.
    it('exposes only the last 3 digits of the ficha phone while the invite is valid', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: true,
        kind: 'patient',
        authUserId: null,
        phone: '+59175550198',
      });

      expect(await service.checkStatus('tok')).toEqual({
        valid: true,
        kind: 'patient',
        phoneHint: '198',
      });
    });

    it('does not give a phone hint for an expired or used invite', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: false,
        kind: 'patient',
        phone: '+59175550198',
      });

      expect(await service.checkStatus('tok')).toEqual({
        valid: false,
        kind: 'patient',
      });
    });
  });

  describe('registrationTarget', () => {
    it('dice de quién es un link vigente (uso interno)', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValue({
        valid: true,
        kind: 'patient',
        userId: 'user-1',
        authUserId: null,
        phone: '+59175550198',
      });

      expect(await service.registrationTarget('tok')).toEqual({
        userId: 'user-1',
        authUserId: null,
        phone: '+59175550198',
      });
    });

    it('null si no existe, venció o ya se usó', async () => {
      mockInviteRepo.findTokenStatus.mockResolvedValueOnce(null);
      expect(await service.registrationTarget('unknown')).toBeNull();

      mockInviteRepo.findTokenStatus.mockResolvedValueOnce({
        valid: false,
        userId: 'user-1',
      });
      expect(await service.registrationTarget('old')).toBeNull();
    });
  });
});
