import type { Prisma, receipts } from '@prisma/client';
import { normalizeForSearch } from '../../../shared/search-text.util';
import type { Receipt, ReceiptLine } from '../../domain/Receipt';

/** Los recibos de antes de `pendingAfter` no lo guardaron. */
function toLines(lines: Prisma.JsonValue): ReceiptLine[] {
  return (
    lines as unknown as (Omit<ReceiptLine, 'pendingAfter'> &
      Partial<ReceiptLine>)[]
  ).map((line) => ({ ...line, pendingAfter: line.pendingAfter ?? null }));
}

export class ReceiptMapper {
  static toDomain(record: receipts): Receipt {
    return {
      paymentId: record.payment_id,
      number: record.number,
      issuedAt: record.issued_at,
      patientId: record.patient_id,
      patientName: record.patient_name,
      patientDocument: record.patient_document,
      amount: Number(record.amount),
      paymentMethod: record.payment_method,
      notes: record.notes,
      lines: toLines(record.lines),
      balanceAfter:
        record.balance_after === null ? null : Number(record.balance_after),
      collectedByName: record.collected_by_name,
    };
  }

  static toPersistence(receipt: Receipt): Prisma.receiptsCreateManyInput {
    return {
      payment_id: receipt.paymentId,
      number: receipt.number,
      issued_at: receipt.issuedAt,
      patient_id: receipt.patientId,
      patient_name: receipt.patientName,
      patient_document: receipt.patientDocument,
      amount: receipt.amount,
      payment_method: receipt.paymentMethod,
      notes: receipt.notes,
      lines: receipt.lines as unknown as Prisma.InputJsonValue,
      balance_after: receipt.balanceAfter,
      collected_by_name: receipt.collectedByName,
      search_text: normalizeForSearch(
        `${receipt.patientName} ${receipt.number}`,
      ),
    };
  }
}
