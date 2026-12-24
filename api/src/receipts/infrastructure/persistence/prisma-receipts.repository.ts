import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { searchWords } from '../../../shared/search-text.util.js';
import type { Receipt } from '../../domain/Receipt.js';
import type {
  IReceiptRepository,
  ReceiptFilters,
  ReceiptPage,
} from '../../domain/ReceiptRepository.js';
import { ReceiptMapper } from './receipt.mapper.js';
import { issueMissingReceipts } from './receipt-writes.js';

@Injectable()
export class PrismaReceiptsRepository implements IReceiptRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(
    filters: ReceiptFilters,
    skip: number,
    take: number,
  ): Promise<ReceiptPage> {
    const where: Prisma.receiptsWhereInput = {
      issued_at: { gte: filters.from, lt: filters.before },
      // Cada palabra tiene que estar: "ana perez" encuentra a "Ana María Pérez".
      AND: searchWords(filters.search).map((word) => ({
        search_text: { contains: word },
      })),
    };
    const [records, totals] = await Promise.all([
      this.prisma.receipts.findMany({
        where,
        orderBy: [{ issued_at: 'desc' }, { number: 'desc' }],
        skip,
        take,
      }),
      this.prisma.receipts.aggregate({
        where,
        _count: { _all: true },
        _sum: { amount: true },
      }),
    ]);
    return {
      items: records.map((r) => ReceiptMapper.toDomain(r)),
      total: totals._count._all,
      totalAmount: Number(totals._sum.amount ?? 0),
    };
  }

  async findByPaymentId(paymentId: string): Promise<Receipt | null> {
    const record = await this.prisma.receipts.findUnique({
      where: { payment_id: paymentId },
    });
    return record ? ReceiptMapper.toDomain(record) : null;
  }

  async findSharedWithPatient(
    patientId: string,
    paymentId: string,
  ): Promise<Receipt | null> {
    const record = await this.prisma.receipts.findFirst({
      where: {
        payment_id: paymentId,
        patient_id: patientId,
        payments: { quotes: { shared_at: { not: null } } },
      },
    });
    return record ? ReceiptMapper.toDomain(record) : null;
  }

  async findQuotesMissingReceipts(): Promise<string[]> {
    const rows = await this.prisma.payments.findMany({
      where: { receipt: { is: null } },
      distinct: ['quote_id'],
      select: { quote_id: true },
    });
    return rows.map((r) => r.quote_id);
  }

  issueMissing(quoteId: string): Promise<number> {
    return this.prisma.transaction((tx) => issueMissingReceipts(tx, quoteId));
  }
}
