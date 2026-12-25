import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { User } from '../../../auth/domain/User';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { ROLES_KEY } from '../../../auth/infrastructure/roles.decorator';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard';
import type { AssistantAdminAccessService } from '../../application/assistant-admin-access.service';
import { AdminAssistantAccessController } from './admin-assistant-access.controller';
import { SetAssistantAdminAccessDto } from './dto/set-assistant-admin-access.dto';

const NOW = new Date('2026-09-26T12:00:00Z');
const DOCTOR_ID = '5b0e9d4e-6a51-4c0f-9d5f-2f6f1f0f7a11';
const admin = new User(
  'admin-1',
  'auth-1',
  'admin@example.com',
  UserRole.ADMIN,
  'Admin',
  null,
  null,
  true,
  NOW,
  NOW,
);

describe('AdminAssistantAccessController', () => {
  const access = { statusOfDoctor: jest.fn(), setForDoctor: jest.fn() };
  const controller = new AdminAssistantAccessController(
    access as unknown as AssistantAdminAccessService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('solo el administrador, con sesión, en la ruta de la ficha del doctor', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminAssistantAccessController),
    ).toEqual([SupabaseAuthGuard, RolesGuard]);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminAssistantAccessController),
    ).toEqual([UserRole.ADMIN]);
    expect(
      Reflect.getMetadata(PATH_METADATA, AdminAssistantAccessController),
    ).toBe('admin/doctors/:id/assistant-admin-access');
  });

  it('consulta si ese doctor tiene el permiso', async () => {
    const status = { enabled: true };
    access.statusOfDoctor.mockResolvedValue(status);

    await expect(controller.status(DOCTOR_ID)).resolves.toBe(status);
    expect(access.statusOfDoctor).toHaveBeenCalledWith(DOCTOR_ID);
  });

  it.each([true, false])(
    'lo cambia a %p dejando quién lo hizo',
    async (enabled) => {
      const status = { enabled };
      access.setForDoctor.mockResolvedValue(status);

      await expect(controller.set(admin, DOCTOR_ID, { enabled })).resolves.toBe(
        status,
      );
      expect(access.setForDoctor).toHaveBeenCalledWith(
        'admin-1',
        DOCTOR_ID,
        enabled,
      );
    },
  );

  describe('SetAssistantAdminAccessDto', () => {
    it.each([true, false])('acepta enabled=%p', async (enabled) => {
      const dto = plainToInstance(SetAssistantAdminAccessDto, { enabled });

      await expect(validate(dto)).resolves.toEqual([]);
    });

    it.each([[undefined], ['true'], [1], [null]])(
      'rechaza enabled=%p',
      async (enabled) => {
        const dto = plainToInstance(SetAssistantAdminAccessDto, { enabled });

        expect(await validate(dto)).not.toEqual([]);
      },
    );
  });
});
