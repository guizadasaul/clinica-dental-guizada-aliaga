import type { Quote } from '../../quotes/domain/Quote';
import type { Receipt, ReceiptLine } from './Receipt';

/** Lo que el pago no alcanzó a asignar a ningún tratamiento. */
export const UNASSIGNED_LINE_NAME = 'Pago a cuenta';

export interface ReceiptPatient {
  firstName: string;
  lastNamePaternal: string;
  lastNameMaternal: string | null;
  documentType: string | null;
  dni: string | null;
}

export interface ReceiptExtras {
  /** Lo que el paciente quedaba debiendo en total; null si no se sabe. */
  balanceAfter: number | null;
  collectedByName: string | null;
}

const DOCUMENT_LABELS: Record<string, string> = {
  ci: 'CI',
  nit: 'NIT',
  pasaporte: 'Pasaporte',
};

const toCents = (bs: number) => Math.round(bs * 100);

function patientName(patient: ReceiptPatient): string {
  return [patient.firstName, patient.lastNamePaternal, patient.lastNameMaternal]
    .filter(Boolean)
    .join(' ');
}

function patientDocument(patient: ReceiptPatient): string | null {
  if (!patient.dni) {
    return null;
  }
  const label = DOCUMENT_LABELS[patient.documentType ?? ''];
  return label ? `${label} ${patient.dni}` : patient.dni;
}

/**
 * Arma el recibo de un pago a partir de su presupuesto. Los tratamientos y
 * los montos son los que ya calculó computeQuoteBalance; si el pago superó lo
 * que se debía, la diferencia va en su propia línea para que la suma cierre.
 */
export function buildReceipt(
  quote: Quote,
  paymentId: string,
  patient: ReceiptPatient,
  extras: ReceiptExtras,
): Receipt {
  const payment = quote.payments.find((p) => p.id === paymentId);
  if (!payment) {
    throw new Error(`El pago ${paymentId} no es del presupuesto ${quote.id}`);
  }

  const quoteLines = new Map(quote.lines.map((l) => [l.key, l]));
  // Sin saldo del paciente, el de hoy tampoco es el que quedaba entonces.
  const knowsPending = extras.balanceAfter !== null;
  const lines: ReceiptLine[] = payment.covered.map((c) => {
    const line = quoteLines.get(c.lineKey);
    return {
      treatmentName: c.treatmentName,
      toothNumbers: line?.toothNumbers ?? [],
      amount: c.amount,
      pendingAfter: knowsPending ? (line?.pending ?? null) : null,
    };
  });
  const unassigned =
    toCents(payment.amount) -
    lines.reduce((sum, l) => sum + toCents(l.amount), 0);
  if (unassigned > 0) {
    lines.push({
      treatmentName: UNASSIGNED_LINE_NAME,
      toothNumbers: [],
      amount: unassigned / 100,
      pendingAfter: null,
    });
  }

  return {
    paymentId: payment.id,
    number: payment.receiptNumber,
    issuedAt: payment.paymentDate,
    patientId: quote.patientId,
    patientName: patientName(patient),
    patientDocument: patientDocument(patient),
    amount: payment.amount,
    paymentMethod: payment.paymentMethod,
    notes: payment.notes,
    lines,
    balanceAfter: extras.balanceAfter,
    collectedByName: extras.collectedByName,
  };
}
