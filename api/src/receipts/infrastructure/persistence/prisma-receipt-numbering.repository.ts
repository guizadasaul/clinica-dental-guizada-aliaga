import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import { receiptNumberLabel } from '../../domain/receipt-number.js';
import { ReceiptNumberTakenError } from '../../domain/ReceiptNumberTakenError.js';
import type {
  IReceiptNumberingRepository,
  ReceiptNumbering,
} from '../../domain/ReceiptNumberingRepository.js';

/** La única fila de receipt_numbering. */
const ROW_ID = 1;
/** Cuántos números se miran por consulta al buscar uno libre. */
const SCAN_SIZE = 500;

/**
 * El contador lo avanza la base (next_receipt_number(), default de
 * payments.receipt_number): acá solo se lee y se cambia desde dónde sigue.
 */
@Injectable()
export class PrismaReceiptNumberingRepository implements IReceiptNumberingRepository {
  constructor(private readonly prisma: PrismaService) {}

  async get(): Promise<ReceiptNumbering> {
    const [row, last] = await Promise.all([
      this.prisma.receipt_numbering.findUniqueOrThrow({
        where: { id: ROW_ID },
      }),
      this.prisma.payments.findFirst({
        orderBy: [{ created_at: 'desc' }, { receipt_number: 'desc' }],
        select: { receipt_number: true, created_at: true },
      }),
    ]);
    return {
      nextNumber: await this.firstFreeFrom(row.next_number),
      last: last && { number: last.receipt_number, issuedAt: last.created_at },
    };
  }

  async setNext(nextNumber: number): Promise<void> {
    await this.prisma.transaction(async (tx) => {
      // Primero el cambio: bloquea la fila, y un pago en curso termina antes
      // de que se mire si el número está libre. Si no lo está, se deshace.
      await tx.receipt_numbering.update({
        where: { id: ROW_ID },
        data: { next_number: nextNumber, updated_at: new Date() },
      });
      const used = await tx.payments.findUnique({
        where: { receipt_number: receiptNumberLabel(nextNumber) },
        select: { id: true },
      });
      if (used) {
        throw new ReceiptNumberTakenError();
      }
    });
  }

  async firstFreeFrom(value: number): Promise<number> {
    for (let start = value; ; start += SCAN_SIZE) {
      const numbers = Array.from({ length: SCAN_SIZE }, (_, i) => start + i);
      const used = await this.prisma.payments.findMany({
        where: { receipt_number: { in: numbers.map(receiptNumberLabel) } },
        select: { receipt_number: true },
      });
      const taken = new Set(used.map((p) => p.receipt_number));
      const free = numbers.find((n) => !taken.has(receiptNumberLabel(n)));
      if (free !== undefined) {
        return free;
      }
    }
  }
}
