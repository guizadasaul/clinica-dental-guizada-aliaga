import { ConflictException } from '@nestjs/common';
import { ReceiptNumberTakenError } from '../domain/ReceiptNumberTakenError';
import { ReceiptNumberingService } from './receipt-numbering.service';

describe('ReceiptNumberingService', () => {
  const repo = {
    get: jest.fn(),
    setNext: jest.fn(),
    firstFreeFrom: jest.fn(),
  };
  const service = new ReceiptNumberingService(repo);
  const NOW = { nextNumber: 12501, last: null };

  beforeEach(() => {
    jest.resetAllMocks();
    repo.get.mockResolvedValue(NOW);
  });

  it('cambia el próximo número y devuelve cómo quedó', async () => {
    await expect(service.get()).resolves.toBe(NOW);
    await expect(service.setNext(12501)).resolves.toBe(NOW);
    expect(repo.setNext).toHaveBeenCalledWith(12501);
  });

  it('si ya hay un recibo con ese número, dice cuál es el siguiente libre', async () => {
    repo.setNext.mockRejectedValue(new ReceiptNumberTakenError());
    repo.firstFreeFrom.mockResolvedValue(1043);

    const attempt = service.setNext(1000);

    await expect(attempt).rejects.toThrow(ConflictException);
    await expect(attempt).rejects.toThrow(
      'El recibo REC-001000 ya existe. El siguiente número libre es 1043.',
    );
  });

  it('cualquier otro error pasa tal cual', async () => {
    const down = new Error('db');
    repo.setNext.mockRejectedValue(down);
    await expect(service.setNext(5)).rejects.toBe(down);
  });
});
