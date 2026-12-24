import type { QrChargeView } from '../../../finances/application/finances.service.js';
import type { Quote } from '../../../quotes/domain/Quote.js';
import type { QrPaymentAttachment } from '../../domain/ChatAttachment.js';

function round2(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * La tarjeta del QR que va debajo de la respuesta: la imagen, el monto y qué
 * tratamientos cubre. La usan el QR que pide el paciente y el que genera el
 * doctor al confirmar un cobro.
 */
export function qrAttachment(
  view: QrChargeView,
  quote: Quote | undefined,
): QrPaymentAttachment {
  return {
    type: 'qr_payment',
    chargeId: view.chargeId,
    amountBob: round2(view.amount),
    imageBase64: view.qrImageBase64,
    lines: view.lines.map((allocation) => ({
      treatment:
        quote?.lines.find((l) => l.key === allocation.lineKey)?.treatmentName ??
        'Tratamiento',
      amountBob: round2(allocation.amount),
    })),
  };
}
