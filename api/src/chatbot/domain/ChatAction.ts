import type {
  ActionProposalAttachment,
  ActionProposalLine,
  ChatAttachment,
} from './ChatAttachment';
import type { ChatChannel } from './ChatChannel';
import type { ChatLink } from './ChatLink';
import type { ChatLocale } from './ChatLocale';

/** Qué acciones puede proponer el asistente. Cada una tiene su manejador. */
export const CHAT_ACTION_KINDS = [
  'appointment_create',
  'appointment_reschedule',
  'appointment_cancel',
  'appointment_no_show',
  'appointment_undo_no_show',
  'time_block_create',
  'time_block_delete',
  'qr_charge_create',
  'treatment_record',
  'quote_item_add',
  'quote_item_remove',
  'quote_share',
  'medical_history_update',
  'diagnosis_update',
  'patient_contact_update',
  'patient_invite_send',
] as const;
export type ChatActionKind = (typeof CHAT_ACTION_KINDS)[number];

/**
 * pending → executing → done | failed, o pending → discarded | expired.
 * Nunca vuelve atrás: una propuesta se usa una sola vez.
 */
export const CHAT_ACTION_STATUSES = [
  'pending',
  'executing',
  'done',
  'failed',
  'discarded',
  'expired',
] as const;
export type ChatActionStatus = (typeof CHAT_ACTION_STATUSES)[number];

/** Lo que muestra la tarjeta. Queda guardado tal cual: es también el registro de la acción. */
export interface ChatActionSummary {
  title: string;
  lines: ActionProposalLine[];
  note: string | null;
  confirmLabel: string;
  /** Lo que dice la tarjeta cuando quedó hecho («Cita agendada: ...»). */
  doneMessage: string;
}

/**
 * Una acción que el asistente propuso y espera la confirmación del doctor.
 * `payload` es exactamente lo que se le pasará al servicio; se borra al
 * resolverse. Es de un solo dueño (`userId`): nadie más la ve ni la confirma.
 */
export interface ChatAction {
  id: string;
  userId: string;
  sessionId: string | null;
  channel: ChatChannel;
  kind: ChatActionKind;
  patientId: string | null;
  payload: Record<string, unknown> | null;
  summary: ChatActionSummary;
  status: ChatActionStatus;
  locale: ChatLocale;
  expiresAt: Date;
  createdAt: Date;
  resolvedAt: Date | null;
  resultCode: string | null;
  resultMessage: string | null;
  /** Id de lo que se creó o cambió (la cita, la reserva de horario). */
  resultRef: string | null;
}

export interface NewChatActionData {
  userId: string;
  sessionId: string;
  channel: ChatChannel;
  kind: ChatActionKind;
  patientId: string | null;
  payload: Record<string, unknown>;
  summary: ChatActionSummary;
  locale: ChatLocale;
  expiresAt: Date;
  requestId: string | null;
}

export interface ChatActionResolution {
  status: 'done' | 'failed';
  resultCode: string;
  resultMessage: string | null;
  resultRef: string | null;
  resolvedAt: Date;
}

/** Lo que recibe la tarjeta al confirmar o descartar. */
export interface ChatActionOutcome {
  status: ChatActionStatus;
  message: string;
  links: ChatLink[];
  /**
   * Lo que la acción dejó para mostrar (el QR recién generado). Solo en la
   * respuesta de la confirmación que la ejecutó: no se guarda.
   */
  attachments?: ChatAttachment[];
}

export function toProposalAttachment(
  action: ChatAction,
): ActionProposalAttachment {
  return {
    type: 'action',
    actionId: action.id,
    kind: action.kind,
    title: action.summary.title,
    lines: action.summary.lines,
    note: action.summary.note,
    confirmLabel: action.summary.confirmLabel,
    expiresAt: action.expiresAt.toISOString(),
  };
}
