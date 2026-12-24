import { PrismaService } from '../../../shared/prisma/prisma.service';
import { ReceiptNumberTakenError } from '../../domain/ReceiptNumberTakenError';
import { PrismaReceiptNumberingRepository } from './prisma-receipt-numbering.repository';

describe('PrismaReceiptNumberingRepository', () => {
  const tx = {
    receipt_numbering: { update: jest.fn() },
    payments: { findUnique: jest.fn() },
  };
  const prisma = {
    receipt_numbering: { findUniqueOrThrow: jest.fn() },
    payments: { findFirst: jest.fn(), findMany: jest.fn() },
    transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  const repo = new PrismaReceiptNumberingRepository(
    prisma as unknown as PrismaService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.payments.findMany.mockResolvedValue([]);
  });

  it('dice el próximo de verdad: si el del contador ya se usó, el que sigue libre', async () => {
    const createdAt = new Date('2026-12-23T20:00:00.000Z');
    prisma.receipt_numbering.findUniqueOrThrow.mockResolvedValue({
      next_number: 1000,
    });
    prisma.payments.findFirst.mockResolvedValue({
      receipt_number: 'REC-000999',
      created_at: createdAt,
    });
    prisma.payments.findMany.mockResolvedValue([
      { receipt_number: 'REC-001000' },
      { receipt_number: 'REC-001001' },
      { receipt_number: 'REC-001003' },
    ]);

    await expect(repo.get()).resolves.toEqual({
      nextNumber: 1002,
      last: { number: 'REC-000999', issuedAt: createdAt },
    });
  });

  it('sin pagos todavía no hay un último recibo', async () => {
    prisma.receipt_numbering.findUniqueOrThrow.mockResolvedValue({
      next_number: 1,
    });
    prisma.payments.findFirst.mockResolvedValue(null);

    await expect(repo.get()).resolves.toEqual({ nextNumber: 1, last: null });
  });

  it('sigue buscando cuando un tramo entero está usado', async () => {
    prisma.payments.findMany.mockImplementationOnce(
      ({ where }: { where: { receipt_number: { in: string[] } } }) =>
        Promise.resolve(
          where.receipt_number.in.map((n) => ({ receipt_number: n })),
        ),
    );

    await expect(repo.firstFreeFrom(1000)).resolves.toBe(1500);
  });

  it('cambia el contador solo si el número está libre', async () => {
    tx.payments.findUnique.mockResolvedValue(null);
    await repo.setNext(12501);

    expect(tx.receipt_numbering.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { next_number: 12501, updated_at: expect.any(Date) as Date },
    });
    expect(tx.payments.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { receipt_number: 'REC-012501' } }),
    );

    tx.payments.findUnique.mockResolvedValue({ id: 'pay-1' });
    await expect(repo.setNext(1000)).rejects.toThrow(ReceiptNumberTakenError);
  });
});
