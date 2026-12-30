import { ConflictException } from '@nestjs/common';
import { AccountPhoneService } from './account-phone.service';
import type { UserRepository } from '../domain/UserRepository';
import type { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';

const PHONE = '+59171234567';

describe('AccountPhoneService', () => {
  const userRepo = {
    findById: jest.fn(),
    findPhoneOwner: jest.fn(),
    findInactiveAccountsByPhone: jest.fn(),
    findByAuthUserId: jest.fn(),
  };
  const supabase = {
    setConfirmedPhone: jest.fn(),
    createPhoneUser: jest.fn(),
    releasePhone: jest.fn(),
    hasEmailLogin: jest.fn(),
    findLogin: jest.fn(),
    deleteUser: jest.fn(),
  };
  const service = new AccountPhoneService(
    userRepo as unknown as UserRepository,
    supabase as unknown as SupabaseAdminService,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    userRepo.findInactiveAccountsByPhone.mockResolvedValue([]);
  });

  // Un paciente eliminado que vuelve: su cuenta vieja retenía el número.
  describe('número retenido por alguien dado de baja', () => {
    beforeEach(() => {
      userRepo.findInactiveAccountsByPhone.mockResolvedValue(['auth-viejo']);
      supabase.releasePhone.mockResolvedValue(true);
    });

    it('lo libera y habilita el número en la cuenta nueva', async () => {
      supabase.setConfirmedPhone
        .mockResolvedValueOnce({ ok: false, reason: 'phone_in_use' })
        .mockResolvedValueOnce({ ok: true });

      await expect(service.enableLogin('auth-1', PHONE)).resolves.toEqual({
        ok: true,
      });
      expect(supabase.releasePhone).toHaveBeenCalledWith('auth-viejo', PHONE);
    });

    it('lo libera para poder registrarse', async () => {
      supabase.createPhoneUser
        .mockRejectedValueOnce(new ConflictException())
        .mockResolvedValueOnce({ authUserId: 'auth-2' });

      await expect(service.createAccount(PHONE, 'clave')).resolves.toBe(
        'auth-2',
      );

      expect(supabase.createPhoneUser).toHaveBeenCalledTimes(2);
    });
  });

  // El alta por teléfono de antes, cortada a la mitad: la cuenta sin ficha
  // dejaba el número tomado para siempre.
  describe('número retenido por una cuenta que no es de nadie', () => {
    beforeEach(() => {
      supabase.createPhoneUser
        .mockRejectedValueOnce(new ConflictException())
        .mockResolvedValueOnce({ authUserId: 'auth-2' });
      userRepo.findByAuthUserId.mockResolvedValue(null);
    });

    it('si nunca entró, la borra y crea la nueva', async () => {
      supabase.findLogin.mockResolvedValue({
        authUserId: 'auth-suelto',
        hasSignedIn: false,
      });

      await expect(service.createAccount(PHONE, 'clave')).resolves.toBe(
        'auth-2',
      );
      expect(supabase.deleteUser).toHaveBeenCalledWith('auth-suelto');
    });

    it('si ya entró alguna vez, no la toca', async () => {
      supabase.findLogin.mockResolvedValue({
        authUserId: 'auth-suelto',
        hasSignedIn: true,
      });

      await expect(service.createAccount(PHONE, 'clave')).rejects.toThrow(
        ConflictException,
      );
      expect(supabase.deleteUser).not.toHaveBeenCalled();
    });

    it('si es de alguien, tampoco', async () => {
      supabase.findLogin.mockResolvedValue({
        authUserId: 'auth-1',
        hasSignedIn: false,
      });
      userRepo.findByAuthUserId.mockResolvedValue({ id: 'user-1' });

      await expect(service.createAccount(PHONE, 'clave')).rejects.toThrow(
        ConflictException,
      );
      expect(supabase.deleteUser).not.toHaveBeenCalled();
    });
  });

  it('si la cuenta que lo tiene sigue activa, no se le quita', async () => {
    supabase.setConfirmedPhone.mockResolvedValue({
      ok: false,
      reason: 'phone_in_use',
    });
    supabase.createPhoneUser.mockRejectedValue(new ConflictException());

    await expect(service.enableLogin('auth-1', PHONE)).resolves.toEqual({
      ok: false,
      reason: 'phone_in_use',
    });
    await expect(service.createAccount(PHONE, 'clave')).rejects.toThrow(
      ConflictException,
    );
    expect(supabase.releasePhone).not.toHaveBeenCalled();
  });

  it('sin poder averiguar cómo entra, no bloquea quitar el teléfono', async () => {
    userRepo.findById.mockResolvedValue({ phone: PHONE, authUserId: 'auth-1' });
    supabase.hasEmailLogin.mockResolvedValue(null);

    await expect(service.assertCanRemove('user-1')).resolves.toBeUndefined();
  });

  it('un error que no es de teléfono repetido sube tal cual', async () => {
    const boom = new Error('connection lost');

    await expect(
      service.saving('team', () => Promise.reject(boom)),
    ).rejects.toBe(boom);
  });
});
