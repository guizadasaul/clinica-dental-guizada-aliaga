/**
 * Un adjunto que acompaña la respuesta del asistente (CLI-236). Igual que un
 * ChatLink, lo produce una tool y va directo a la respuesta, sin pasar por el
 * modelo: el LLM nunca ve la imagen del QR ni el id del cobro, solo el monto
 * y lo que cubre. La web lo muestra como tarjeta con "Ya pagué" y "Anular";
 * WhatsApp manda la imagen.
 */
export interface QrPaymentAttachment {
  type: 'qr_payment';
  /** Id del cobro: la web lo usa para verificar o anular desde la tarjeta. */
  chargeId: string;
  amountBob: number;
  /** PNG en base64, tal como lo devuelve BANECO. */
  imageBase64: string;
  /** Qué tratamientos cubre, para mostrarlo en la tarjeta. */
  lines: { treatment: string; amountBob: number }[];
  /**
   * Quién lo generó. El del doctor se verifica y se anula con los endpoints
   * de Finanzas; el del paciente (o si falta), con los suyos.
   */
  origin?: 'patient' | 'doctor';
  /** A quién se le cobra: la tarjeta del doctor lo dice, puede tener varias. */
  payer?: string;
}

/** Una fila de la tarjeta de una propuesta: etiqueta y valor listos para mostrar. */
export interface ActionProposalLine {
  label: string;
  value: string;
}

/**
 * Propuesta de una acción que cambia datos (agendar, cancelar...). La web la
 * muestra como tarjeta con el botón de confirmar y «Descartar»: nada se
 * guarda hasta que el doctor confirma con su sesión
 * (POST chat/actions/:id/confirm). Los textos salen del registro guardado en
 * el servidor (chat_actions.summary), nunca del modelo.
 */
export interface ActionProposalAttachment {
  type: 'action';
  actionId: string;
  kind: string;
  title: string;
  lines: ActionProposalLine[];
  /** La consecuencia en una línea («Se avisa al paciente.»), o null. */
  note: string | null;
  /** Verbo y objeto: «Agendar cita», no «Confirmar». */
  confirmLabel: string;
  /** ISO. Pasada esa hora ya no se puede confirmar. */
  expiresAt: string;
}

export type ChatAttachment = QrPaymentAttachment | ActionProposalAttachment;

export function isQrPayment(
  attachment: ChatAttachment,
): attachment is QrPaymentAttachment {
  return attachment.type === 'qr_payment';
}

export function isActionProposal(
  attachment: ChatAttachment,
): attachment is ActionProposalAttachment {
  return attachment.type === 'action';
}

function attachmentKey(attachment: ChatAttachment): string {
  return isQrPayment(attachment)
    ? `qr:${attachment.chargeId}`
    : `action:${attachment.actionId}`;
}

/** Sin repetidos: si el modelo pide el mismo QR dos veces, va una sola tarjeta. */
export function mergeAttachments(
  target: ChatAttachment[],
  incoming: ChatAttachment[],
): void {
  for (const attachment of incoming) {
    const key = attachmentKey(attachment);
    if (!target.some((existing) => attachmentKey(existing) === key)) {
      target.push(attachment);
    }
  }
}
