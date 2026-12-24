import type { Prisma } from '@prisma/client';
import type { Quote } from '../../../quotes/domain/Quote';
import { QUOTE_INCLUDE } from '../../../quotes/infrastructure/persistence/quote-writes';
import { QuoteMapper } from '../../../quotes/infrastructure/persistence/quote.mapper';
import { buildReceipt, type ReceiptPatient } from '../../domain/build-receipt';
import { ReceiptMapper } from './receipt.mapper';

// Emisión del recibo dentro de la transacción que registra el pago: o quedan
// los dos o no queda ninguno. La usan los tres lugares que crean pagos
// (efectivo, QR de un presupuesto y reserva web), el alta de los que faltan y
// los datos de muestra (con ts-node: por eso estos imports van sin sufijo .js).

export interface IssueReceiptOptions {
  /** Quién cobró en efectivo. */
  collectedByName?: string | null;
  /**
   * false si el pago no es de ahora: el saldo de hoy no es el que quedaba
   * entonces, así que el recibo no lo dice.
   */
  withBalance?: boolean;
}

async function readPatient(
  tx: Prisma.TransactionClient,
  patientId: string,
): Promise<ReceiptPatient> {
  const patient = await tx.patients.findUniqueOrThrow({
    where: { id: patientId },
    select: {
      first_name: true,
      last_name_paternal: true,
      last_name_maternal: true,
      document_type: true,
      dni: true,
    },
  });
  return {
    firstName: patient.first_name,
    lastNamePaternal: patient.last_name_paternal,
    lastNameMaternal: patient.last_name_maternal,
    documentType: patient.document_type,
    dni: patient.dni,
  };
}

/**
 * Lo que el paciente queda debiendo: este presupuesto más los otros que ya se
 * compartieron con él. Un borrador no cuenta: el paciente todavía no lo vio.
 */
async function patientBalance(
  tx: Prisma.TransactionClient,
  quote: Quote,
): Promise<number> {
  const others = await tx.quotes.findMany({
    where: {
      patient_id: quote.patientId,
      id: { not: quote.id },
      shared_at: { not: null },
    },
    select: { total_amount: true, total_paid: true },
  });
  const cents = others.reduce(
    (sum, q) =>
      sum +
      Math.max(
        0,
        Math.round((Number(q.total_amount) - Number(q.total_paid)) * 100),
      ),
    Math.round(quote.balance * 100),
  );
  return cents / 100;
}

/** El recibo de un pago recién registrado; `quote` es el presupuesto ya recalculado. */
export async function issueReceipt(
  tx: Prisma.TransactionClient,
  quote: Quote,
  paymentId: string,
  { collectedByName = null, withBalance = true }: IssueReceiptOptions = {},
): Promise<void> {
  const receipt = buildReceipt(
    quote,
    paymentId,
    await readPatient(tx, quote.patientId),
    {
      balanceAfter: withBalance ? await patientBalance(tx, quote) : null,
      collectedByName,
    },
  );
  await tx.receipts.create({ data: ReceiptMapper.toPersistence(receipt) });
}

/**
 * Los recibos que le faltan a un presupuesto (pagos anteriores a los recibos).
 * Van sin saldo ni quién cobró: ese dato no se guardó. Idempotente: si otro
 * proceso ya creó alguno, lo saltea.
 */
export async function issueMissingReceipts(
  tx: Prisma.TransactionClient,
  quoteId: string,
): Promise<number> {
  const missing = await tx.payments.findMany({
    where: { quote_id: quoteId, receipt: { is: null } },
    select: { id: true },
  });
  if (missing.length === 0) {
    return 0;
  }
  const record = await tx.quotes.findUniqueOrThrow({
    where: { id: quoteId },
    include: QUOTE_INCLUDE,
  });
  const quote = QuoteMapper.toDomain(record);
  const patient = await readPatient(tx, quote.patientId);
  const { count } = await tx.receipts.createMany({
    data: missing.map(({ id }) =>
      ReceiptMapper.toPersistence(
        buildReceipt(quote, id, patient, {
          balanceAfter: null,
          collectedByName: null,
        }),
      ),
    ),
    skipDuplicates: true,
  });
  return count;
}
