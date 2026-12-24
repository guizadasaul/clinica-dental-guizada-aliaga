import { createHash, randomBytes } from 'node:crypto';
import {
  ConflictException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import type { ChatActor } from '../domain/ChatActor';
import { chatAuditContext } from '../domain/ChatAudit';
import type { ChatAuditContext } from '../domain/ChatAudit';
import type { ChatChannel } from '../domain/ChatChannel';
import { ChatRepository } from '../domain/ChatRepository';
import type { ChatRepository as IChatRepository } from '../domain/ChatRepository';
import type { ChatSession } from '../domain/ChatSession';
import type { ChatLink } from '../domain/ChatLink';
import type { ChatAttachment } from '../domain/ChatAttachment';
import type { ChatLocale } from '../domain/ChatLocale';
import type { LlmMessage } from '../domain/LlmProvider';
import type { ChannelAssurance, ToolContext } from '../domain/ToolContext';
import { readEnvInt } from '../../shared/env.util';
import { AgentRunner } from './agent-runner';
import { ChatActionsService } from './chat-actions.service';
import type { ActionHistoryNote } from './chat-actions.service';
import { ChatAuditLogger } from './chat-audit.logger';
import { SystemPromptBuilder } from './system-prompt.builder';
import { isFeatureEnabled } from './tool-features';

export const DEFAULT_CONTEXT_MESSAGES = 12;
export const DEFAULT_CONTEXT_MAX_CHARS = 8000;
export const DEFAULT_DAILY_MESSAGES_USER = 100;
/** Doctores y administrador: trabajan con el asistente la jornada entera. */
export const DEFAULT_DAILY_MESSAGES_STAFF = 300;
export const DEFAULT_DAILY_MESSAGES_ANON = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Entrada única del chatbot para todos los canales (web, WhatsApp). El
 * `actor` llega ya resuelto por el canal a partir de la autenticación —
 * nunca se deriva del texto del mensaje.
 */
export interface IncomingChatMessage {
  actor: ChatActor;
  channel: ChatChannel;
  /**
   * Qué tan cierta es la identidad del actor en este canal. Lo fija el canal
   * (sesión web, número vinculado, número del perfil), nunca el mensaje.
   */
  assurance: ChannelAssurance;
  /** Conversación existente de un usuario autenticado. */
  sessionId?: string;
  /** Token opaco de la conversación de un visitante anónimo. */
  anonToken?: string;
  /**
   * Canales sin sesión propia (WhatsApp, CLI-101): el usuario sigue en su
   * última conversación de ese canal en vez de abrir una nueva por mensaje.
   */
  resumeLatestSession?: boolean;
  /**
   * El anonToken lo derivó el servidor (WhatsApp: del número), no un
   * cliente: si su conversación no existe, se crea con ese mismo token.
   */
  serverIssuedAnonToken?: boolean;
  text: string;
  locale?: ChatLocale;
  /** Correlación de los eventos de auditoría (x-request-id). */
  requestId?: string;
}

export interface ChatReply {
  /** id de la conversación (para un usuario, lo que manda en el próximo mensaje). */
  sessionId: string;
  /** Solo para anónimos: el token a reenviar para seguir la conversación. */
  anonToken: string | null;
  reply: string;
  /** Links para mostrar junto a la respuesta (ej. el de reserva). */
  links: ChatLink[];
  /** Adjuntos para mostrar junto a la respuesta (el QR de pago, CLI-236). */
  attachments: ChatAttachment[];
}

interface ResolvedSession {
  session: ChatSession;
  anonToken: string | null;
}

export function hashAnonToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

interface HistoryEntry {
  role: 'user' | 'assistant';
  content: string;
  createdAt: Date;
}

/**
 * Cada nota va a la primera respuesta del asistente posterior a la propuesta
 * (la del turno que la creó). Las que no tienen respuesta en la ventana se
 * dejan afuera.
 */
export function withActionNotes(
  messages: HistoryEntry[],
  notes: ActionHistoryNote[],
): { role: 'user' | 'assistant'; content: string }[] {
  let next = 0;
  return messages.map(({ role, content, createdAt }) => {
    if (role !== 'assistant') {
      return { role, content };
    }
    const own: string[] = [];
    while (
      next < notes.length &&
      notes[next].at.getTime() <= createdAt.getTime()
    ) {
      own.push(notes[next].text);
      next++;
    }
    return { role, content: [content, ...own].join('\n') };
  });
}

/**
 * Orquesta un turno (CLI-85): resuelve la conversación del actor, persiste
 * el mensaje, arma la ventana de contexto y corre el agente. No sabe nada de
 * HTTP ni de WhatsApp: el canal llega como dato.
 */
@Injectable()
export class ChatService {
  /**
   * Conversaciones con un turno en curso (CLI-145). Dos mensajes en paralelo
   * en la misma conversación cruzaban el historial y las respuestas. Es en
   * memoria, como el throttler: alcanza mientras la API corra en un solo
   * proceso.
   */
  private readonly activeSessions = new Set<string>();

  constructor(
    @Inject(ChatRepository) private readonly chatRepo: IChatRepository,
    private readonly agent: AgentRunner,
    private readonly promptBuilder: SystemPromptBuilder,
    private readonly audit: ChatAuditLogger,
    private readonly actions: ChatActionsService,
  ) {}

  async handleMessage(message: IncomingChatMessage): Promise<ChatReply> {
    const started = Date.now();
    this.ensureEnabled();
    let audit = chatAuditContext(
      message.requestId ?? null,
      message.actor,
      message.anonToken ? hashAnonToken(message.anonToken) : null,
    );
    // Antes de resolver la sesión: sin cupo no se crea ninguna conversación.
    await this.ensureWithinDailyQuota(message.actor, message.anonToken, audit);
    const { session, anonToken } = await this.resolveSession(message, audit);
    if (anonToken) {
      audit = chatAuditContext(
        audit.requestId,
        message.actor,
        hashAnonToken(anonToken),
      );
    }
    if (this.activeSessions.has(session.id)) {
      throw new ConflictException(
        'Todavía estoy respondiendo tu mensaje anterior',
      );
    }
    this.activeSessions.add(session.id);
    try {
      return await this.runTurn(message, session.id, anonToken, audit, started);
    } finally {
      this.activeSessions.delete(session.id);
    }
  }

  private async runTurn(
    message: IncomingChatMessage,
    sessionId: string,
    anonToken: string | null,
    audit: ChatAuditContext,
    started: number,
  ): Promise<ChatReply> {
    await this.chatRepo.appendMessage(sessionId, {
      role: 'user',
      content: message.text,
    });
    const history = await this.loadHistory(sessionId, message.actor);
    const context: ToolContext = {
      channel: message.channel,
      assurance: message.assurance,
      sessionId,
      requestId: message.requestId ?? null,
      locale: message.locale ?? 'es',
    };

    const result = await this.agent.run({
      actor: message.actor,
      context,
      system: this.promptBuilder.build(message.actor, new Date(), context),
      history,
      locale: message.locale,
      audit,
    });
    const totalMs = Date.now() - started;

    await this.chatRepo.appendMessage(sessionId, {
      role: 'assistant',
      content: result.reply,
      toolNames: result.toolNames,
      latencyMs: totalMs,
      promptTokens: result.usage.promptTokens,
      completionTokens: result.usage.completionTokens,
      errorCode: result.errorCode,
      deniedTools: result.toolCalls.filter((t) => t.status === 'denied').length,
    });
    this.audit.turn(audit, {
      channel: message.channel,
      tools: result.toolCalls,
      llmMs: result.llmLatencyMs,
      totalMs,
      promptTokens: result.usage.promptTokens,
      cachedPromptTokens: result.cachedPromptTokens,
      completionTokens: result.usage.completionTokens,
      iterations: result.iterations,
      errorCode: result.errorCode,
    });

    return {
      sessionId: sessionId,
      anonToken,
      reply: result.reply,
      links: result.links,
      attachments: result.attachments,
    };
  }

  /** Borra una conversación propia. 404 si no existe o es de otro usuario. */
  async deleteSession(
    userId: string,
    sessionId: string,
    audit?: ChatAuditContext,
  ): Promise<void> {
    // Antes de borrarla: después la propuesta ya no sabe de qué conversación era.
    await this.actions.discardPending(userId, sessionId);
    const deleted = await this.chatRepo.deleteSessionForUser(sessionId, userId);
    if (!deleted) {
      if (audit) {
        this.audit.security(audit, 'foreign_or_unknown_session');
      }
      throw new NotFoundException('Conversación no encontrada');
    }
  }

  /**
   * Borra todas las conversaciones del usuario (derecho a borrar su
   * historial). Lo que el asistente le había propuesto y no confirmó se
   * descarta: no queda nada a medio hacer de un chat que ya no existe.
   */
  async deleteAllSessions(userId: string): Promise<void> {
    await this.actions.discardPending(userId);
    await this.chatRepo.deleteAllForUser(userId);
  }

  /** Kill switch: el chat queda apagado salvo CHATBOT_ENABLED="true". */
  private ensureEnabled(): void {
    if (process.env['CHATBOT_ENABLED'] !== 'true') {
      throw new ServiceUnavailableException(
        'El asistente no está disponible en este momento',
      );
    }
  }

  /**
   * Cuota diaria desde la base (el throttler es en memoria y por IP): mensajes
   * del usuario en las últimas 24 h, en todas sus conversaciones; para un
   * anónimo, los de su conversación (el rate limit por IP cubre el resto).
   */
  private async ensureWithinDailyQuota(
    actor: ChatActor,
    anonToken: string | undefined,
    audit: ChatAuditContext,
  ): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    let sent: number;
    let limit: number;
    if (actor.kind === 'user') {
      sent = await this.chatRepo.countUserMessagesSince(actor.userId, since);
      limit =
        actor.role === UserRole.PATIENT
          ? readEnvInt('CHAT_DAILY_MESSAGES_USER', DEFAULT_DAILY_MESSAGES_USER)
          : readEnvInt(
              'CHAT_DAILY_MESSAGES_STAFF',
              DEFAULT_DAILY_MESSAGES_STAFF,
            );
    } else {
      sent = anonToken
        ? await this.chatRepo.countAnonMessagesSince(
            hashAnonToken(anonToken),
            since,
          )
        : 0;
      limit = readEnvInt(
        'CHAT_DAILY_MESSAGES_ANON',
        DEFAULT_DAILY_MESSAGES_ANON,
      );
    }
    if (sent >= limit) {
      this.audit.security(audit, 'daily_quota_exceeded');
      throw new HttpException(
        'Alcanzaste el límite diario de mensajes del asistente',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private async resolveUserSession(
    message: IncomingChatMessage,
    userId: string,
    audit: ChatAuditContext,
  ): Promise<ResolvedSession> {
    if (message.sessionId) {
      const session = await this.chatRepo.findSessionForUser(
        message.sessionId,
        userId,
      );
      // Misma respuesta para "no existe" y "es de otro usuario": no se
      // confirma la existencia de conversaciones ajenas.
      if (!session) {
        this.audit.security(audit, 'foreign_or_unknown_session');
        throw new NotFoundException('Conversación no encontrada');
      }
      return { session, anonToken: null };
    }
    if (message.resumeLatestSession) {
      const latest = await this.chatRepo.findLatestSessionForUser(
        userId,
        message.channel,
      );
      if (latest) {
        return { session: latest, anonToken: null };
      }
    }
    const session = await this.chatRepo.createSession({
      userId,
      channel: message.channel,
      anonTokenHash: null,
    });
    return { session, anonToken: null };
  }

  private async resolveSession(
    message: IncomingChatMessage,
    audit: ChatAuditContext,
  ): Promise<ResolvedSession> {
    const { actor } = message;
    if (actor.kind === 'user') {
      return this.resolveUserSession(message, actor.userId, audit);
    }

    if (message.anonToken) {
      const session = await this.chatRepo.findSessionByAnonTokenHash(
        hashAnonToken(message.anonToken),
      );
      if (session) {
        return { session, anonToken: message.anonToken };
      }
    }
    // Sin token, o con uno cuya conversación ya no existe (retención): se
    // emite uno nuevo generado por el servidor, nunca uno elegido por el
    // cliente. La excepción es un token que ya derivó el servidor (WhatsApp).
    const anonToken =
      message.serverIssuedAnonToken && message.anonToken
        ? message.anonToken
        : randomBytes(32).toString('base64url');
    const session = await this.chatRepo.createSession({
      userId: null,
      channel: message.channel,
      anonTokenHash: hashAnonToken(anonToken),
    });
    return { session, anonToken };
  }

  /**
   * Últimos CHAT_CONTEXT_MESSAGES mensajes (solo user/assistant: los
   * resultados de tools de turnos anteriores no se guardan ni se reenvían),
   * recortando desde el más viejo si superan CHAT_CONTEXT_MAX_CHARS. El
   * mensaje actual del usuario siempre queda.
   *
   * Lo que el asistente propuso (las tarjetas) no está en el texto guardado:
   * se agrega acá, con el estado de este momento, a la respuesta del turno
   * que lo propuso. Así el modelo sabe si el doctor confirmó o descartó.
   */
  private async loadHistory(
    sessionId: string,
    actor: ChatActor,
  ): Promise<LlmMessage[]> {
    const limit = readEnvInt('CHAT_CONTEXT_MESSAGES', DEFAULT_CONTEXT_MESSAGES);
    const maxChars = readEnvInt(
      'CHAT_CONTEXT_MAX_CHARS',
      DEFAULT_CONTEXT_MAX_CHARS,
    );
    // Las respuestas de fallback (turnos con error_code) no se reenvían: en
    // vivo, un "no puedo responder" en el historial hacía que el turno
    // siguiente contestara "no tengo esa herramienta" sin intentar ninguna
    // (CLI-145). El mensaje del usuario de ese turno sí queda.
    const recent = (
      await this.chatRepo.findRecentMessages(sessionId, limit)
    ).filter((m) => !(m.role === 'assistant' && m.errorCode));

    const notes =
      actor.kind === 'user' && recent.length > 0 && isFeatureEnabled('actions')
        ? await this.actions.historyNotes(sessionId, recent[0].createdAt)
        : [];
    const entries = withActionNotes(recent, notes);

    const kept: LlmMessage[] = [];
    let totalChars = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const { role, content } = entries[i];
      totalChars += content.length;
      if (kept.length > 0 && totalChars > maxChars) {
        break;
      }
      kept.unshift({ role, content });
    }
    return kept;
  }
}
