import { paymentMethodLabel } from '../../quotes/utils/quote-lines';
import { CLINIC_TIME_ZONE } from '../../../shared/utils/clinic-date.util';
import { CLINIC_CONTACT } from '../../../shared/utils/contact-links.util';
import { formatAmount, formatBs } from '../../../shared/utils/money.util';
import type { Receipt, ReceiptLine } from '../models/receipt.model';

/**
 * Una fila del recibo. La pantalla, el papel y el PDF dibujan estas mismas
 * filas: lo que dice el recibo se decide acá, una sola vez.
 */
export type ReceiptRow =
  | { kind: 'rule' | 'gap' }
  | { kind: 'center' | 'heading' | 'text'; text: string }
  /** `value` va en null si el monto está en las filas de abajo («A cuenta»). */
  | { kind: 'item'; label: string; detail: string | null; value: string | null }
  | { kind: 'pair' | 'total'; label: string; value: string };

export const RECEIPT_LOGO_URL = '/assets/images/logo-recibo.png';

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat('es-BO', {
  timeZone: CLINIC_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "23/12/2026 16:40", en hora de la clínica. */
export function receiptDateTime(iso: string): string {
  const parts = new Map(
    DATE_TIME_FORMATTER.formatToParts(new Date(iso)).map((p) => [p.type, p.value]),
  );
  const date = ['day', 'month', 'year'].map((t) => parts.get(t as Intl.DateTimeFormatPartTypes));
  return `${date.join('/')} ${parts.get('hour')}:${parts.get('minute')}`;
}

function teethDetail(toothNumbers: number[]): string | null {
  if (toothNumbers.length === 0) {
    return null;
  }
  return `${toothNumbers.length === 1 ? 'Pieza' : 'Piezas'} ${toothNumbers.join(', ')}`;
}

/**
 * Lo que se pagó de un tratamiento. Si fue solo una parte: cuánto dejó a cuenta
 * y su saldo. El recibo es para el paciente: nunca le dice que «debe».
 */
function lineRows(line: ReceiptLine): ReceiptRow[] {
  const label = line.treatmentName;
  const detail = teethDetail(line.toothNumbers);
  if (!line.pendingAfter) {
    return [{ kind: 'item', label, detail, value: formatAmount(line.amount) }];
  }
  // Los espacios lo separan de los otros tratamientos: sus filas van juntas.
  return [
    { kind: 'gap' },
    { kind: 'item', label, detail, value: null },
    { kind: 'pair', label: 'A cuenta', value: formatAmount(line.amount) },
    { kind: 'pair', label: 'Saldo pendiente', value: formatAmount(line.pendingAfter) },
    { kind: 'gap' },
  ];
}

/** Los tratamientos, sin espacios al principio, al final ni repetidos. */
function linesRows(lines: ReceiptLine[]): ReceiptRow[] {
  return lines
    .flatMap(lineRows)
    .filter(({ kind }, i, rows) => {
      const next = rows[i + 1]?.kind;
      return kind !== 'gap' || (i > 0 && next !== undefined && next !== 'gap');
    });
}

export function receiptRows(receipt: Receipt): ReceiptRow[] {
  const rows: ReceiptRow[] = [
    { kind: 'center', text: CLINIC_CONTACT.address },
    { kind: 'center', text: CLINIC_CONTACT.city },
    { kind: 'center', text: `WhatsApp ${CLINIC_CONTACT.phoneLabel}` },
    { kind: 'rule' },
    { kind: 'heading', text: `Recibo ${receipt.number}` },
    { kind: 'text', text: receiptDateTime(receipt.issuedAt) },
    { kind: 'text', text: `Paciente: ${receipt.patientName}` },
  ];
  if (receipt.patientDocument) {
    rows.push({ kind: 'text', text: receipt.patientDocument });
  }
  rows.push(
    { kind: 'rule' },
    ...linesRows(receipt.lines),
    { kind: 'rule' },
    { kind: 'total', label: 'Total pagado', value: formatBs(receipt.amount) },
  );
  if (receipt.paymentMethod) {
    rows.push({
      kind: 'pair',
      label: 'Forma de pago',
      value: paymentMethodLabel(receipt.paymentMethod),
    });
  }
  if (receipt.balanceAfter !== null) {
    rows.push({ kind: 'pair', label: 'Saldo pendiente total', value: formatBs(receipt.balanceAfter) });
  }
  if (receipt.collectedByName) {
    rows.push({ kind: 'pair', label: 'Cobrado por', value: receipt.collectedByName });
  }
  if (receipt.notes) {
    rows.push({ kind: 'text', text: `Nota: ${receipt.notes}` });
  }
  rows.push(
    { kind: 'rule' },
    { kind: 'center', text: '¡Gracias por confiar en nosotros!' },
    { kind: 'center', text: 'Este recibo no es factura.' },
  );
  return rows;
}
