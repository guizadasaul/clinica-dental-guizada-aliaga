import type { Prisma } from '@prisma/client';
import type { Quote } from '../../../quotes/domain/Quote';
import { QuoteMapper } from '../../../quotes/infrastructure/persistence/quote.mapper';
import { issueMissingReceipts, issueReceipt } from './receipt-writes';

const QUOTE = {
  id: 'quote-1',
  patientId: 'patient-1',
  balance: 100.1,
  lines: [{ key: 'item-1', treatmentName: 'Limpieza', toothNumbers: [] }],
  payments: ['pay-1', 'pay-2'].map((id, i) => ({
    id,
    amount: 180,
    receiptNumber: `REC-00100${i}`,
    paymentDate: new Date('2026-12-23T20:40:00.000Z'),
    paymentMethod: 'cash',
    notes: null,
    covered: [{ lineKey: 'item-1', treatmentName: 'Limpieza', amount: 180 }],
  })),
} as unknown as Quote;

describe('receipt-writes', () => {
  const tx = {
    patients: { findUniqueOrThrow: jest.fn() },
    quotes: { findMany: jest.fn(), findUniqueOrThrow: jest.fn() },
    payments: { findMany: jest.fn() },
    receipts: { create: jest.fn(), createMany: jest.fn() },
  };
  const client = tx as unknown as Prisma.TransactionClient;

  beforeEach(() => {
    jest.clearAllMocks();
    tx.patients.findUniqueOrThrow.mockResolvedValue({
      first_name: 'Ana',
      last_name_paternal: 'Pérez',
      last_name_maternal: null,
      document_type: 'ci',
      dni: '1234567',
    });
    tx.quotes.findMany.mockResolvedValue([]);
  });

  afterAll(() => jest.restoreAllMocks());

  it('guarda el recibo con el saldo de todos sus presupuestos compartidos', async () => {
    tx.quotes.findMany.mockResolvedValue([
      { total_amount: '300', total_paid: '99.8' },
      // Uno sobrepagado no descuenta de lo que debe en los otros.
      { total_amount: '50', total_paid: '80' },
    ]);

    await issueReceipt(client, QUOTE, 'pay-1', {
      collectedByName: 'Dra. Ana Ruiz',
    });

    expect(tx.quotes.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          patient_id: 'patient-1',
          id: { not: 'quote-1' },
          shared_at: { not: null },
        },
      }),
    );
    expect(tx.receipts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payment_id: 'pay-1',
        number: 'REC-001000',
        patient_name: 'Ana Pérez',
        patient_document: 'CI 1234567',
        balance_after: 300.3,
        collected_by_name: 'Dra. Ana Ruiz',
        search_text: 'ana perez rec-001000',
      }) as object,
    });
  });

  it('un pago que no es de ahora no dice el saldo', async () => {
    await issueReceipt(client, QUOTE, 'pay-1', { withBalance: false });

    expect(tx.quotes.findMany).not.toHaveBeenCalled();
    expect(tx.receipts.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        balance_after: null,
        collected_by_name: null,
      }) as object,
    });
  });

  it('crea solo los que faltan, sin saldo ni quién cobró', async () => {
    jest.spyOn(QuoteMapper, 'toDomain').mockReturnValue(QUOTE);
    tx.payments.findMany.mockResolvedValue([{ id: 'pay-2' }]);
    tx.receipts.createMany.mockResolvedValue({ count: 1 });

    await expect(issueMissingReceipts(client, 'quote-1')).resolves.toBe(1);

    expect(tx.receipts.createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          payment_id: 'pay-2',
          balance_after: null,
          collected_by_name: null,
        }),
      ],
      skipDuplicates: true,
    });
  });

  it('si no falta ninguno no hace nada', async () => {
    tx.payments.findMany.mockResolvedValue([]);

    await expect(issueMissingReceipts(client, 'quote-1')).resolves.toBe(0);
    expect(tx.receipts.createMany).not.toHaveBeenCalled();
  });
});
