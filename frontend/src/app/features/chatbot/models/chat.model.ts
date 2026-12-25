/** Link que acompaña una respuesta (ej. el de reserva). Lo arma el backend, nunca el modelo. */
export interface ChatLink {
  label: string;
  url: string;
}

/**
 * QR de pago que generó el asistente: el que pide el paciente (CLI-236) o el
 * que genera el doctor al confirmar un cobro. Lo arma el backend, nunca el
 * modelo: la imagen y el chargeId no pasan por el LLM.
 */
export interface ChatQrPayment {
  type: 'qr_payment';
  chargeId: string;
  amountBob: number;
  /** PNG en base64. */
  imageBase64: string;
  lines: { treatment: string; amountBob: number }[];
  /**
   * Quién lo generó. El del doctor se verifica y se anula con Finanzas; el
   * del paciente (o si falta), con sus propios endpoints.
   */
  origin?: 'patient' | 'doctor';
  /** A quién se le cobra: solo en el QR del doctor. */
  payer?: string;
}

/** Una fila de la tarjeta de una propuesta: etiqueta y valor listos para mostrar. */
export interface ChatActionLine {
  label: string;
  value: string;
}

/**
 * Algo que el asistente propone hacer (agendar, cancelar...) y que espera la
 * confirmación del doctor. Los textos salen del registro guardado en el
 * servidor, nunca del modelo; al confirmar, el cliente manda solo el
 * `actionId`.
 */
export interface ChatActionProposal {
  type: 'action';
  actionId: string;
  kind: string;
  title: string;
  lines: ChatActionLine[];
  /** La consecuencia en una línea («Se avisa al paciente.»), o null. */
  note: string | null;
  /** Verbo y objeto: «Agendar cita». */
  confirmLabel: string;
  /** ISO. Pasada esa hora ya no se puede confirmar. */
  expiresAt: string;
}

export type ChatAttachment = ChatQrPayment | ChatActionProposal;

export type ChatActionStatus =
  'pending' | 'executing' | 'done' | 'failed' | 'discarded' | 'expired';

/** POST /chat/actions/:id/confirm y /discard: en qué quedó la propuesta. */
export interface ChatActionOutcome {
  status: ChatActionStatus;
  /** Ya en el idioma del doctor: «Cita agendada: …» o el motivo por el que no se guardó. */
  message: string;
  links: ChatLink[];
  /** Lo que queda a la vista después de confirmar: el QR de un cobro. */
  attachments?: ChatAttachment[];
}

/** GET /chat/actions: lo que el chat del doctor pide al cargar. */
export interface ChatActionsState {
  /** false: el asistente solo consulta; el chat no ofrece agendar ni cambiar nada. */
  enabled: boolean;
  /** Las propuestas que todavía puede confirmar. */
  pending: ChatActionProposal[];
  /**
   * El administrador le dio su permiso en el asistente: además de lo suyo le
   * pregunta por lo de la clínica entera. Solo viene cuando es cierto.
   */
  adminAccess?: true;
}

/** POST /chat/messages (usuario autenticado). */
export interface ChatMessageResponse {
  sessionId: string;
  reply: string;
  links: ChatLink[];
  /** Solo el chat autenticado los manda; puede faltar en respuestas viejas. */
  attachments?: ChatAttachment[];
}

/** POST /public/chat/messages (visitante sin sesión). */
export interface PublicChatMessageResponse {
  sessionToken: string;
  reply: string;
  links: ChatLink[];
}
