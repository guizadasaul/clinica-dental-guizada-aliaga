import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ReceiptRepository } from '../domain/ReceiptRepository';
import { ReceiptsService } from './receipts.service';
import { ReceiptBackfillService } from './receipt-backfill.service';

const repo = {
  list: jest.fn(),
  findByPaymentId: jest.fn(),
  findSharedWithPatient: jest.fn(),
  findQuotesMissingReceipts: jest.fn(),
  issueMissing: jest.fn(),
};

async function build() {
  const module = await Test.createTestingModule({
    providers: [
      ReceiptsService,
      ReceiptBackfillService,
      { provide: ReceiptRepository, useValue: repo },
    ],
  }).compile();
  return {
    service: module.get(ReceiptsService),
    backfill: module.get(ReceiptBackfillService),
  };
}

beforeEach(() => jest.clearAllMocks());

describe('ReceiptsService', () => {
  it('toma los días en hora de La Paz, con el último incluido', async () => {
    const { service } = await build();
    repo.list.mockResolvedValue({ items: [], total: 0, totalAmount: 0 });

    const result = await service.list({
      search: 'ana',
      from: '2026-12-01',
      to: '2026-12-23',
      page: 3,
    });

    expect(repo.list).toHaveBeenCalledWith(
      {
        search: 'ana',
        from: new Date('2026-12-01T04:00:00.000Z'),
        before: new Date('2026-12-24T04:00:00.000Z'),
      },
      40,
      20,
    );
    expect(result).toMatchObject({ page: 3, pageSize: 20 });
  });

  it('sin filtros trae la primera página completa', async () => {
    const { service } = await build();
    repo.list.mockResolvedValue({ items: [], total: 0, totalAmount: 0 });

    await service.list({});

    expect(repo.list).toHaveBeenCalledWith(
      { search: undefined, from: undefined, before: undefined },
      0,
      20,
    );
  });

  it('una fecha que no existe es un 400, no un error interno', async () => {
    const { service } = await build();

    await expect(service.list({ from: '2026-13-45' })).rejects.toThrow(
      BadRequestException,
    );
  });

  it('findOne y findForPatient devuelven el recibo o 404', async () => {
    const { service } = await build();
    repo.findByPaymentId
      .mockResolvedValueOnce({ number: 'REC-1' })
      .mockResolvedValueOnce(null);
    repo.findSharedWithPatient
      .mockResolvedValueOnce({ number: 'REC-1' })
      .mockResolvedValueOnce(null);

    await expect(service.findOne('pay-1')).resolves.toEqual({
      number: 'REC-1',
    });
    await expect(service.findOne('pay-9')).rejects.toThrow(NotFoundException);
    await expect(service.findForPatient('p1', 'pay-1')).resolves.toEqual({
      number: 'REC-1',
    });
    await expect(service.findForPatient('p2', 'pay-1')).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('ReceiptBackfillService', () => {
  const original = process.env.RECEIPT_BACKFILL;
  afterEach(() => {
    if (original === undefined) {
      delete process.env.RECEIPT_BACKFILL;
    } else {
      process.env.RECEIPT_BACKFILL = original;
    }
  });

  it('completa cada presupuesto y sigue aunque uno falle', async () => {
    const { backfill } = await build();
    repo.findQuotesMissingReceipts.mockResolvedValue(['q1', 'q2', 'q3']);
    repo.issueMissing
      .mockResolvedValueOnce(2)
      .mockRejectedValueOnce(new Error('sin conexión'))
      .mockResolvedValueOnce(1);

    await expect(backfill.run()).resolves.toBe(3);
  });

  it('un error al buscar no tumba el arranque', async () => {
    const { backfill } = await build();
    repo.findQuotesMissingReceipts.mockRejectedValue('sin conexión');

    await expect(backfill.run()).resolves.toBe(0);
  });

  it('corre al arrancar, salvo con RECEIPT_BACKFILL=off', async () => {
    const { backfill } = await build();
    repo.findQuotesMissingReceipts.mockResolvedValue([]);

    process.env.RECEIPT_BACKFILL = 'off';
    backfill.onApplicationBootstrap();
    expect(repo.findQuotesMissingReceipts).not.toHaveBeenCalled();

    delete process.env.RECEIPT_BACKFILL;
    backfill.onApplicationBootstrap();
    expect(repo.findQuotesMissingReceipts).toHaveBeenCalledTimes(1);
  });
});
