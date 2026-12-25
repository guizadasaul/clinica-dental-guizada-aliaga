import { Logger, NotFoundException } from '@nestjs/common';
import { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { UserRepository } from '../../auth/domain/UserRepository';
import type { ChannelLinkingService } from './channel-linking.service';
import { WhatsappAccessService } from './whatsapp-access.service';

const NOW = new Date('2026-09-26T12:00:00Z');

function account(role: UserRole, whatsapp = true): User {
  return new User(
    'doc-1',
    'auth-1',
    'doctora@example.com',
    role,
    'Dra. Prueba',
    '+59171234567',
    null,
    true,
    NOW,
    NOW,
    false,
    null,
    whatsapp,
  );
}

describe('WhatsappAccessService', () => {
  const findById = jest.fn();
  const whatsappStatus = jest.fn();
  const setWhatsappAccess = jest.fn();
  const service = new WhatsappAccessService(
    { findById } as unknown as UserRepository,
    { whatsappStatus, setWhatsappAccess } as unknown as ChannelLinkingService,
  );
  let logSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.resetAllMocks();
    logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => logSpy.mockRestore());

  describe('statusOfDoctor', () => {
    it('devuelve el estado del asistente de ese doctor', async () => {
      const doctor = account(UserRole.ODONTOLOGIST);
      const status = { enabled: true, link: null };
      findById.mockResolvedValue(doctor);
      whatsappStatus.mockResolvedValue(status);

      await expect(service.statusOfDoctor('doc-1')).resolves.toBe(status);
      expect(whatsappStatus).toHaveBeenCalledWith(doctor);
    });

    it.each([
      ['no existe', null],
      ['es un paciente', account(UserRole.PATIENT)],
      ['es el administrador', account(UserRole.ADMIN)],
    ])('si la cuenta %s, responde 404', async (_name, found) => {
      findById.mockResolvedValue(found);

      await expect(service.statusOfDoctor('doc-1')).rejects.toThrow(
        new NotFoundException('Doctor no encontrado'),
      );
      expect(whatsappStatus).not.toHaveBeenCalled();
    });
  });

  describe('setForDoctor', () => {
    it('lo desactiva y devuelve el estado nuevo', async () => {
      const status = { enabled: false, link: null };
      findById.mockResolvedValue(account(UserRole.ODONTOLOGIST));
      whatsappStatus.mockResolvedValue(status);

      await expect(
        service.setForDoctor('admin-1', 'doc-1', false),
      ).resolves.toBe(status);
      expect(setWhatsappAccess).toHaveBeenCalledWith('doc-1', false);
      expect(whatsappStatus).toHaveBeenCalledWith({
        id: 'doc-1',
        chatWhatsappEnabled: false,
      });
    });

    it('lo vuelve a activar', async () => {
      findById.mockResolvedValue(account(UserRole.ODONTOLOGIST, false));
      whatsappStatus.mockResolvedValue({ enabled: true, link: null });

      await service.setForDoctor('admin-1', 'doc-1', true);

      expect(setWhatsappAccess).toHaveBeenCalledWith('doc-1', true);
      expect(whatsappStatus).toHaveBeenCalledWith({
        id: 'doc-1',
        chatWhatsappEnabled: true,
      });
    });

    it('deja en el registro quién lo cambió y a quién, sin nombres, correos ni números', async () => {
      findById.mockResolvedValue(account(UserRole.ODONTOLOGIST));

      await service.setForDoctor('admin-1', 'doc-1', false);

      const [line] = logSpy.mock.calls[0] as [string];
      expect(JSON.parse(line)).toMatchObject({
        event: 'chat.whatsapp_access',
        admin: 'admin-1',
        doctor: 'doc-1',
        enabled: false,
      });
      expect(line).not.toContain('Prueba');
      expect(line).not.toContain('example.com');
      expect(line).not.toContain('7123');
    });

    it('a una cuenta que no es de un doctor no le cambia nada: 404', async () => {
      findById.mockResolvedValue(account(UserRole.PATIENT));

      await expect(
        service.setForDoctor('admin-1', 'doc-1', false),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(setWhatsappAccess).not.toHaveBeenCalled();
      expect(logSpy).not.toHaveBeenCalled();
    });
  });
});
