import { NotFoundException } from '@nestjs/common';
import { TreatmentPricesService } from './treatment-prices.service';
import { TreatmentNotInCatalogError } from '../domain/TreatmentPrice';
import type { ITreatmentRepository } from '../domain/TreatmentRepository';

const CONSULTATION = {
  id: 't-consulta',
  code: 'consulta_odontologica',
  name: 'Consulta odontológica',
  categoryCode: 'basicos',
  categoryName: 'Básicos',
  categoryColor: '#334155',
  currency: 'BOB',
  basePrice: 50,
};
const IMPLANT = {
  ...CONSULTATION,
  id: 't-implante',
  code: 'implante_dental',
  name: 'Implante dental',
  categoryCode: 'cirugia_oral',
  categoryName: 'Cirugía oral',
  currency: 'USD',
  basePrice: 700,
};

describe('TreatmentPricesService', () => {
  const repo = {
    findActive: jest.fn(),
    findDefaultConsultation: jest.fn(),
    updatePrices: jest.fn(),
  };
  const service = new TreatmentPricesService(
    repo as unknown as ITreatmentRepository,
  );

  beforeEach(() => {
    jest.resetAllMocks();
    repo.findActive.mockResolvedValue([CONSULTATION, IMPLANT]);
    repo.findDefaultConsultation.mockResolvedValue(CONSULTATION);
  });

  it('lista el catálogo con su precio y marca la consulta que se cobra en la web', async () => {
    await expect(service.list()).resolves.toEqual([
      {
        id: 't-consulta',
        name: 'Consulta odontológica',
        categoryCode: 'basicos',
        categoryName: 'Básicos',
        currency: 'BOB',
        basePrice: 50,
        isWebConsultation: true,
      },
      {
        id: 't-implante',
        name: 'Implante dental',
        categoryCode: 'cirugia_oral',
        categoryName: 'Cirugía oral',
        currency: 'USD',
        basePrice: 700,
        isWebConsultation: false,
      },
    ]);
  });

  it('sin consulta configurada, no marca ninguna', async () => {
    repo.findDefaultConsultation.mockResolvedValue(null);

    const prices = await service.list();

    expect(prices.some((p) => p.isWebConsultation)).toBe(false);
  });

  it('guarda los cambios juntos y devuelve la lista como quedó', async () => {
    const changes = [{ treatmentId: 't-implante', basePrice: 750 }];

    const prices = await service.update(changes);

    expect(repo.updatePrices).toHaveBeenCalledWith(changes);
    expect(prices).toHaveLength(2);
  });

  it('un tratamiento que ya no está en el catálogo es un 404 que lo explica', async () => {
    repo.updatePrices.mockRejectedValue(new TreatmentNotInCatalogError());

    await expect(
      service.update([{ treatmentId: 't-x', basePrice: 10 }]),
    ).rejects.toThrow(NotFoundException);
    expect(repo.findActive).not.toHaveBeenCalled();
  });

  it('cualquier otro error pasa tal cual', async () => {
    repo.updatePrices.mockRejectedValue(new Error('sin conexión'));

    await expect(service.update([])).rejects.toThrow('sin conexión');
  });
});
