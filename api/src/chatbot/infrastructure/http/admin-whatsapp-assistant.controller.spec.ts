import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { User } from '../../../auth/domain/User';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { ROLES_KEY } from '../../../auth/infrastructure/roles.decorator';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard';
import type { WhatsappAccessService } from '../../application/whatsapp-access.service';
import { AdminWhatsappAssistantController } from './admin-whatsapp-assistant.controller';
import { SetWhatsappAssistantDto } from './dto/set-whatsapp-assistant.dto';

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

describe('AdminWhatsappAssistantController', () => {
  const access = { statusOfDoctor: jest.fn(), setForDoctor: jest.fn() };
  const controller = new AdminWhatsappAssistantController(
    access as unknown as WhatsappAccessService,
  );

  beforeEach(() => jest.clearAllMocks());

  it('solo el administrador, con sesión, en la ruta de la ficha del doctor', () => {
    expect(
      Reflect.getMetadata(GUARDS_METADATA, AdminWhatsappAssistantController),
    ).toEqual([SupabaseAuthGuard, RolesGuard]);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminWhatsappAssistantController),
    ).toEqual([UserRole.ADMIN]);
    expect(
      Reflect.getMetadata(PATH_METADATA, AdminWhatsappAssistantController),
    ).toBe('admin/doctors/:id/whatsapp-assistant');
  });

  it('consulta el estado del asistente de ese doctor', async () => {
    const status = { enabled: true, link: null };
    access.statusOfDoctor.mockResolvedValue(status);

    await expect(controller.status(DOCTOR_ID)).resolves.toBe(status);
    expect(access.statusOfDoctor).toHaveBeenCalledWith(DOCTOR_ID);
  });

  it('lo desactiva dejando quién lo hizo', async () => {
    const status = { enabled: false, link: null };
    access.setForDoctor.mockResolvedValue(status);

    await expect(
      controller.set(admin, DOCTOR_ID, { enabled: false }),
    ).resolves.toBe(status);
    expect(access.setForDoctor).toHaveBeenCalledWith(
      'admin-1',
      DOCTOR_ID,
      false,
    );
  });

  describe('SetWhatsappAssistantDto', () => {
    it.each([true, false])('acepta enabled=%p', async (enabled) => {
      const dto = plainToInstance(SetWhatsappAssistantDto, { enabled });

      await expect(validate(dto)).resolves.toEqual([]);
    });

    it.each([[undefined], ['true'], [1], [null]])(
      'rechaza enabled=%p',
      async (enabled) => {
        const dto = plainToInstance(SetWhatsappAssistantDto, { enabled });

        const errors = await validate(dto);
        expect(errors).toHaveLength(1);
        expect(errors[0].constraints).toEqual({
          isBoolean: 'enabled debe ser true o false',
        });
      },
    );
  });
});
