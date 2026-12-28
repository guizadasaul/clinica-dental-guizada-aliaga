import { PrismaService } from '../../../shared/prisma/prisma.service';
import { PrismaReceiptsRepository } from './prisma-receipts.repository';
import { issueMissingReceipts } from './receipt-writes';

jest.mock('./receipt-writes', () => ({ issueMissingReceipts: jest.fn() }));

const RECORD = {
  payment_id: 'pay-1',
  number: 'REC-001000',
  issued_at: new Date('2026-12-23T20:40:00.000Z'),
  patient_id: 'patient-1',
  patient_name: 'Ana Pérez',
  patient_document: null,
  amount: '180.50',
  payment_method: 'cash',
  notes: null,
  lines: [{ treatmentName: 'Limpieza', toothNumbers: [], amount: 180.5 }],
  balance_after: '0',
  collected_by_name: null,
  search_text: 'ana perez rec-001000',
  created_at: new Date('2026-12-23T20:40:00.000Z'),
};

describe('PrismaReceiptsRepository', () => {
  const prisma = {
    receipts: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      aggregate: jest.fn(),
    },
    payments: { findMany: jest.fn() },
    transaction: jest.fn((fn: (tx: unknown) => unknown) => fn('tx')),
  };
  const repo = new PrismaReceiptsRepository(prisma as unknown as PrismaService);

  beforeEach(() => jest.clearAllMocks());

  it('lista con filtros y devuelve cuántos son y cuánto suman en total', async () => {
    prisma.receipts.findMany.mockResolvedValue([RECORD]);
    prisma.receipts.aggregate.mockResolvedValue({
      _count: { _all: 45 },
      _sum: { amount: '9000.50' },
    });
    const from = new Date('2026-12-01T04:00:00.000Z');
    const before = new Date('2027-01-01T04:00:00.000Z');

    const page = await repo.list({ search: 'Ana PÉREZ', from, before }, 20, 20);

    const where = {
      issued_at: { gte: from, lt: before },
      AND: [
        { search_text: { contains: 'ana' } },
        { search_text: { contains: 'perez' } },
      ],
    };
    expect(prisma.receipts.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where, skip: 20, take: 20 }),
    );
    expect(prisma.receipts.aggregate).toHaveBeenCalledWith(
      expect.objectContaining({ where }),
    );
    expect(page).toMatchObject({ total: 45, totalAmount: 9000.5 });
    expect(page.items[0]).toMatchObject({ amount: 180.5, balanceAfter: 0 });
    // Este recibo es de antes de guardar lo que faltaba de cada tratamiento.
    expect(page.items[0].lines[0].pendingAfter).toBeNull();
  });

  it('sin recibos el total es 0', async () => {
    prisma.receipts.findMany.mockResolvedValue([]);
    prisma.receipts.aggregate.mockResolvedValue({
      _count: { _all: 0 },
      _sum: { amount: null },
    });

    await expect(repo.list({}, 0, 20)).resolves.toEqual({
      items: [],
      total: 0,
      totalAmount: 0,
    });
  });

  it('findByPaymentId trae el recibo o null', async () => {
    prisma.receipts.findUnique
      .mockResolvedValueOnce({ ...RECORD, balance_after: null })
      .mockResolvedValueOnce(null);

    await expect(repo.findByPaymentId('pay-1')).resolves.toMatchObject({
      number: 'REC-001000',
      balanceAfter: null,
    });
    await expect(repo.findByPaymentId('pay-9')).resolves.toBeNull();
  });

  it('al paciente solo le da los suyos, de un presupuesto compartido', async () => {
    prisma.receipts.findFirst
      .mockResolvedValueOnce(RECORD)
      .mockResolvedValueOnce(null);

    await expect(
      repo.findSharedWithPatient('patient-1', 'pay-1'),
    ).resolves.toMatchObject({ paymentId: 'pay-1' });
    await expect(
      repo.findSharedWithPatient('patient-2', 'pay-1'),
    ).resolves.toBeNull();
    expect(prisma.receipts.findFirst).toHaveBeenCalledWith({
      where: {
        payment_id: 'pay-1',
        patient_id: 'patient-1',
        payments: { quotes: { shared_at: { not: null } } },
      },
    });
  });

  it('busca los presupuestos con pagos sin recibo y los completa', async () => {
    prisma.payments.findMany.mockResolvedValue([{ quote_id: 'quote-1' }]);
    (issueMissingReceipts as jest.Mock).mockResolvedValue(2);

    await expect(repo.findQuotesMissingReceipts()).resolves.toEqual([
      'quote-1',
    ]);
    await expect(repo.issueMissing('quote-1')).resolves.toBe(2);
    expect(issueMissingReceipts).toHaveBeenCalledWith('tx', 'quote-1');
  });
});
