import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { TreatmentPricesService } from '../../application/treatment-prices.service';
import { UserRole } from '../../../auth/domain/value-objects/UserRole';
import { ROLES_KEY } from '../../../auth/infrastructure/roles.decorator';
import { AdminTreatmentPricesController } from './admin-treatment-prices.controller';
import { TreatmentsController } from './treatments.controller';
import { UpdateTreatmentPricesDto } from './dto/update-treatment-prices.dto';

const ID = '6f1c1a52-6f0f-4a55-8f7c-0b1c8f0e2a11';

describe('AdminTreatmentPricesController', () => {
  const service = { list: jest.fn(), update: jest.fn() };
  const controller = new AdminTreatmentPricesController(
    service as unknown as TreatmentPricesService,
  );

  it('lista y guarda por el servicio', async () => {
    service.list.mockResolvedValue(['lista']);
    service.update.mockResolvedValue(['nueva']);
    const changes = [{ treatmentId: ID, basePrice: 300 }];

    await expect(controller.list()).resolves.toEqual(['lista']);
    await expect(controller.update({ changes })).resolves.toEqual(['nueva']);
    expect(service.update).toHaveBeenCalledWith(changes);
  });

  it('solo el administrador cambia precios, también por el catálogo', () => {
    const roles = (target: object): unknown =>
      new Reflector().get(ROLES_KEY, target as never);

    expect(roles(AdminTreatmentPricesController)).toEqual([UserRole.ADMIN]);
    // eslint-disable-next-line @typescript-eslint/unbound-method -- solo se lee su decorador
    const { create, update } = TreatmentsController.prototype;
    expect(roles(create)).toEqual([UserRole.ADMIN]);
    expect(roles(update)).toEqual([UserRole.ADMIN]);
  });
});

describe('UpdateTreatmentPricesDto', () => {
  const errorsFor = (changes: unknown) =>
    validate(plainToInstance(UpdateTreatmentPricesDto, { changes }));

  it.each([
    ['un precio entero', [{ treatmentId: ID, basePrice: 250 }]],
    ['con centavos', [{ treatmentId: ID, basePrice: 250.5 }]],
  ])('acepta %s', async (_, changes) => {
    await expect(errorsFor(changes)).resolves.toHaveLength(0);
  });

  it.each([
    ['nada', []],
    ['cero', [{ treatmentId: ID, basePrice: 0 }]],
    ['negativo', [{ treatmentId: ID, basePrice: -5 }]],
    ['tres decimales', [{ treatmentId: ID, basePrice: 10.555 }]],
    ['un millón', [{ treatmentId: ID, basePrice: 1_000_000 }]],
    ['texto', [{ treatmentId: ID, basePrice: '250' }]],
    ['un id que no es', [{ treatmentId: 'x', basePrice: 250 }]],
    ['un cambio vacío', [null]],
    [
      'el mismo dos veces',
      [
        { treatmentId: ID, basePrice: 1 },
        { treatmentId: ID, basePrice: 2 },
      ],
    ],
  ])('rechaza %s', async (_, changes) => {
    await expect(errorsFor(changes)).resolves.not.toHaveLength(0);
  });
});
