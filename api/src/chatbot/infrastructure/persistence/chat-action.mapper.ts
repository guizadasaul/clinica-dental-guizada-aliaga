import type { chat_actions, Prisma } from '@prisma/client';
import type {
  ChatAction,
  ChatActionKind,
  ChatActionStatus,
  ChatActionSummary,
} from '../../domain/ChatAction';
import type { ActionProposalLine } from '../../domain/ChatAttachment';
import type { ChatChannel } from '../../domain/ChatChannel';
import type { ChatLocale } from '../../domain/ChatLocale';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function toLines(value: unknown): ActionProposalLine[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((line) => ({
    label: text(line['label']),
    value: text(line['value']),
  }));
}

/**
 * El resumen lo escribió el servidor al proponer, pero se lee de una columna
 * JSON: se arma campo por campo, sin confiar en la forma.
 */
function toSummary(value: Prisma.JsonValue): ChatActionSummary {
  const summary = isRecord(value) ? value : {};
  const note = summary['note'];
  return {
    title: text(summary['title']),
    lines: toLines(summary['lines']),
    note: typeof note === 'string' ? note : null,
    confirmLabel: text(summary['confirmLabel']),
    doneMessage: text(summary['doneMessage']),
  };
}

/** Los CHECK de la migración garantizan los valores de channel y status. */
export class ChatActionMapper {
  static toDomain(record: chat_actions): ChatAction {
    return {
      id: record.id,
      userId: record.user_id,
      sessionId: record.session_id,
      channel: record.channel as ChatChannel,
      kind: record.kind as ChatActionKind,
      patientId: record.patient_id,
      payload: isRecord(record.payload) ? record.payload : null,
      summary: toSummary(record.summary),
      status: record.status as ChatActionStatus,
      locale: record.locale as ChatLocale,
      expiresAt: record.expires_at,
      createdAt: record.created_at,
      resolvedAt: record.resolved_at,
      resultCode: record.result_code,
      resultMessage: record.result_message,
      resultRef: record.result_ref,
    };
  }
}
