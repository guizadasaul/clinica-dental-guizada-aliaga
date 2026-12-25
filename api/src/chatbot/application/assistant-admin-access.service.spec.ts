import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { UserRepository } from '../../auth/domain/UserRepository';
import { AssistantAdminAccessService } from './assistant-admin-access.service';

const NOW = new Date('2026-09-26T12:00:00Z');

function account(
  role: UserRole,
  { adminAccess = false, isActive = true } = {},
): User {
  return new User(
    'doc-1',
    'auth-1',
    'doctora@example.com',
    role,
    'Dra. Prueba',
    '+59171234567',
    null,
    isActive,
    NOW,
    NOW,
    false,
    null,
    true,
    adminAccess,
  );
}

describe('AssistantAdminAccessService', () => {
  const findById = jest.fn();
  const setChatAdminAccess = jest.fn();
  const service = new AssistantAdminAccessService({
    findById,
    setChatAdminAccess,
  } as unknown as UserRepository);
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => logSpy.mockRestore());

  describe('statusOfDoctor', () => {
    it.each([true, false])(
      'dice si ese doctor tiene el permiso (%p)',
      async (adminAccess) => {
        findById.mockResolvedValue(
          account(UserRole.ODONTOLOGIST, { adminAccess }),
        );

        await expect(service.statusOfDoctor('doc-1')).resolves.toEqual({
          enabled: adminAccess,
        });
      },
    );

    it.each([
      ['no existe', null],
      ['es un paciente', account(UserRole.PATIENT)],
      ['es el administrador', account(UserRole.ADMIN)],
    ])('si la cuenta %s, responde 404', async (_name, found) => {
      findById.mockResolvedValue(found);

      await expect(service.statusOfDoctor('doc-1')).rejects.toThrow(
        new NotFoundException('Doctor no encontrado'),
      );
    });
  });

  describe('setForDoctor', () => {
    it('se lo da a un doctor activo y deja quién lo hizo, sin nombres ni números', async () => {
      findById.mockResolvedValue(account(UserRole.ODONTOLOGIST));
      setChatAdminAccess.mockResolvedValue(true);

      await expect(
        service.setForDoctor('admin-1', 'doc-1', true),
      ).resolves.toEqual({ enabled: true });

      expect(setChatAdminAccess).toHaveBeenCalledWith('doc-1', true);
      expect(logSpy).toHaveBeenCalledTimes(1);
      const [line] = logSpy.mock.calls[0] as [string];
      expect(JSON.parse(line)).toEqual({
        event: 'chat.admin_access',
        admin: 'admin-1',
        doctor: 'doc-1',
        enabled: true,
        ts: expect.any(String) as string,
      });
      expect(line).not.toContain('Dra. Prueba');
      expect(line).not.toContain('59171234567');
      expect(line).not.toContain('example.com');
    });

    it('se lo quita', async () => {
      findById.mockResolvedValue(
        account(UserRole.ODONTOLOGIST, { adminAccess: true }),
      );
      setChatAdminAccess.mockResolvedValue(true);

      await expect(
        service.setForDoctor('admin-1', 'doc-1', false),
      ).resolves.toEqual({ enabled: false });
      expect(setChatAdminAccess).toHaveBeenCalledWith('doc-1', false);
    });

    it('a un doctor dado de baja se lo puede quitar', async () => {
      findById.mockResolvedValue(
        account(UserRole.ODONTOLOGIST, { adminAccess: true, isActive: false }),
      );
      setChatAdminAccess.mockResolvedValue(true);

      await expect(
        service.setForDoctor('admin-1', 'doc-1', false),
      ).resolves.toEqual({ enabled: false });
    });

    it('a un doctor dado de baja no se lo da', async () => {
      findById.mockResolvedValue(
        account(UserRole.ODONTOLOGIST, { isActive: false }),
      );

      await expect(
        service.setForDoctor('admin-1', 'doc-1', true),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(setChatAdminAccess).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });

    it('si lo dieron de baja justo antes de guardar, no queda dado ni registrado', async () => {
      findById.mockResolvedValue(account(UserRole.ODONTOLOGIST));
      setChatAdminAccess.mockResolvedValue(false);

      await expect(
        service.setForDoctor('admin-1', 'doc-1', true),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(logSpy).not.toHaveBeenCalled();
    });

    it.each([
      ['no existe', null],
      ['es un paciente', account(UserRole.PATIENT)],
      ['es el administrador', account(UserRole.ADMIN)],
    ])(
      'si la cuenta %s, responde 404 y no guarda nada',
      async (_name, found) => {
        findById.mockResolvedValue(found);

        await expect(
          service.setForDoctor('admin-1', 'doc-1', true),
        ).rejects.toThrow(new NotFoundException('Doctor no encontrado'));
        expect(setChatAdminAccess).not.toHaveBeenCalled();
      },
    );
  });
});
