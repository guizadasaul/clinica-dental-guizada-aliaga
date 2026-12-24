import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { THROTTLER_LIMIT } from '@nestjs/throttler/dist/throttler.constants';
import { ParseUUIDPipe } from '@nestjs/common';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard';
import { ROLES_KEY } from '../../../auth/infrastructure/roles.decorator';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard';
import type { ChatActionsService } from '../../application/chat-actions.service';
import { appUser } from '../../application/testing/doctor-fixtures';
import { ChatActionsController } from './chat-actions.controller';

const ACTION_ID = '0b0f7c06-6f0e-4d53-9d6a-2a4f3c1d9e10';

describe('ChatActionsController', () => {
  const service = {
    state: jest.fn(),
    confirm: jest.fn(),
    discard: jest.fn(),
  };
  const controller = new ChatActionsController(
    service as unknown as ChatActionsService,
  );
  const doctor = appUser();

  beforeEach(() => jest.clearAllMocks());

  describe('quién puede llamarlo', () => {
    it('exige sesión y rol de odontólogo en todo el controlador', () => {
      expect(Reflect.getMetadata('__guards__', ChatActionsController)).toEqual([
        SupabaseAuthGuard,
        RolesGuard,
      ]);
      expect(Reflect.getMetadata(ROLES_KEY, ChatActionsController)).toEqual([
        UserRole.ODONTOLOGIST,
      ]);
    });

    it.each(['state', 'confirm', 'discard'] as const)(
      '%s no relaja el rol con un decorador propio',
      (method) => {
        expect(
          Reflect.getMetadata(
            ROLES_KEY,
            // eslint-disable-next-line @typescript-eslint/unbound-method -- solo se lee su decorador
            ChatActionsController.prototype[method],
          ),
        ).toBeUndefined();
      },
    );

    it.each(['confirm', 'discard'] as const)(
      '%s solo acepta un UUID como id',
      (method) => {
        const args = Reflect.getMetadata(
          ROUTE_ARGS_METADATA,
          ChatActionsController,
          method,
        ) as Record<string, { data?: string; pipes: unknown[] }>;
        const idParam = Object.values(args).find((arg) => arg.data === 'id');

        expect(idParam?.pipes).toEqual([ParseUUIDPipe]);
      },
    );
  });

  it('state devuelve si hay acciones y las tarjetas pendientes del doctor de la sesión', async () => {
    const state = {
      enabled: true,
      pending: [{ type: 'action', actionId: ACTION_ID }],
    };
    service.state.mockResolvedValue(state);

    await expect(controller.state(doctor)).resolves.toBe(state);
    expect(service.state).toHaveBeenCalledWith(doctor);
  });

  it('confirm pasa el usuario de la sesión y el id: nada más viene del cliente', async () => {
    const outcome = { status: 'done', message: 'Cita agendada', links: [] };
    service.confirm.mockResolvedValue(outcome);

    await expect(
      controller.confirm(doctor, ACTION_ID, 'req-abc-123'),
    ).resolves.toBe(outcome);
    expect(service.confirm).toHaveBeenCalledWith(
      doctor,
      ACTION_ID,
      'req-abc-123',
    );
  });

  it('discard pasa el usuario de la sesión y el id', async () => {
    const outcome = { status: 'discarded', message: 'Descartada.', links: [] };
    service.discard.mockResolvedValue(outcome);

    await expect(controller.discard(doctor, ACTION_ID)).resolves.toBe(outcome);
    expect(service.discard).toHaveBeenCalledWith(
      doctor,
      ACTION_ID,
      expect.stringMatching(/^[0-9a-f-]{36}$/),
    );
  });

  it('un x-request-id inválido se reemplaza por uno propio', async () => {
    service.confirm.mockResolvedValue({});

    await controller.confirm(doctor, ACTION_ID, 'con espacios \n');

    const [, , requestId] = service.confirm.mock.calls[0] as string[];
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  describe('rate limit', () => {
    const originalEnv = process.env;

    afterEach(() => {
      process.env = originalEnv;
    });

    it.each(['confirm', 'discard'] as const)(
      '%s: 30 por minuto por defecto, y lo que diga THROTTLE_CHAT_ACTIONS_PER_MINUTE',
      (method) => {
        process.env = { ...originalEnv };
        delete process.env['THROTTLE_CHAT_ACTIONS_PER_MINUTE'];
        const limit = Reflect.getMetadata(
          `${THROTTLER_LIMIT}default`,
          // eslint-disable-next-line @typescript-eslint/unbound-method -- solo se lee su decorador
          ChatActionsController.prototype[method],
        ) as () => number;

        expect(limit()).toBe(30);
        process.env['THROTTLE_CHAT_ACTIONS_PER_MINUTE'] = '5';
        expect(limit()).toBe(5);
      },
    );
  });
});
