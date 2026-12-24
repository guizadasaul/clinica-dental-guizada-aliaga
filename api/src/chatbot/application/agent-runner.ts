import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ChatActor } from '../domain/ChatActor';
import type { ChatAuditContext } from '../domain/ChatAudit';
import {
  LlmInvalidResponseError,
  LlmProvider,
  LlmRateLimitedError,
  LlmUnavailableError,
} from '../domain/LlmProvider';
import type {
  LlmMessage,
  LlmProvider as ILlmProvider,
  LlmRequest,
  LlmResponse,
  LlmToolCall,
  LlmUsage,
} from '../domain/LlmProvider';
import { ToolExecutionPort } from '../domain/ToolExecution';
import type { ToolExecutionPort as IToolExecutionPort } from '../domain/ToolExecution';
import type { ToolContext } from '../domain/ToolContext';
import { isProposalTool } from '../domain/toolPermissions';
import { readEnvInt } from '../../shared/env.util';
import { fallbackReply } from './fallback-reply';
import {
  actionReply,
  claimsProposal,
  linkOnlyReply,
  mergeLinks,
  noProposalReply,
  qrOnlyReply,
  removeUrls,
  withoutLinkAnnouncements,
} from './reply-links';
import { guardOutput } from './output-guard';
import type { OutputGuardAction } from './output-guard';
import type { ChatLink } from '../domain/ChatLink';
import { isActionProposal, mergeAttachments } from '../domain/ChatAttachment';
import type { ChatAttachment } from '../domain/ChatAttachment';
import type { ChatLocale } from './fallback-reply';
import type { ToolCallAudit } from './chat-audit.logger';

export const DEFAULT_MAX_TOOL_ITERATIONS = 4;
/**
 * Lo que recibe el modelo cuando anuncia una tarjeta que no existe. No viene
 * del doctor ni se guarda en la conversación: vale solo dentro del turno.
 */
export const NO_CARD_YET =
  '[Sistema] No hay ninguna tarjeta: no llamaste a la herramienta. Si ya tienes los datos, llama ahora a la herramienta propose_ que corresponde; si falta alguno, pregúntalo. No escribas tú "[Propuesta: ...]" ni que hay algo para confirmar.';
/** Tool calls que se ejecutan por iteración; el resto recibe un error sin ejecutarse. */
export const MAX_TOOL_CALLS_PER_ITERATION = 3;

export type AgentErrorCode =
  | 'llm_unavailable'
  | 'llm_rate_limited'
  | 'llm_invalid_response'
  | 'empty_response'
  | 'internal_error';

export interface AgentRunInput {
  actor: ChatActor;
  /** Canal y certeza de la identidad: decide qué tools existen en este turno. */
  context: ToolContext;
  system: string;
  /** Historial reciente user/assistant, terminando en el mensaje actual del usuario. */
  history: LlmMessage[];
  locale?: ChatLocale;
  /** Identidad redactada del turno, para correlacionar los eventos de seguridad. */
  audit?: ChatAuditContext;
}

export interface AgentRunResult {
  reply: string;
  /** Links que produjeron las tools (ej. el de reserva); los agrega el backend, no el modelo. */
  links: ChatLink[];
  /** Adjuntos que produjeron las tools (el QR de pago, CLI-236); tampoco pasan por el modelo. */
  attachments: ChatAttachment[];
  /** Tools pedidas por el modelo y enviadas a ejecutar, en orden (métricas). */
  toolNames: string[];
  /** Cada tool ejecutada con su resultado y duración (auditoría, CLI-98). */
  toolCalls: ToolCallAudit[];
  usage: LlmUsage;
  /** Tokens de entrada que el proveedor sirvió desde su caché (métricas de costo, CLI-99). */
  cachedPromptTokens: number;
  llmLatencyMs: number;
  /** Iteraciones del loop que terminaron en tool calls. */
  iterations: number;
  errorCode: AgentErrorCode | null;
  /** Qué hizo el OutputGuard con la respuesta (auditoría, CLI-98). */
  guardAction: OutputGuardAction;
}

interface RunState {
  toolNames: string[];
  toolCalls: ToolCallAudit[];
  links: ChatLink[];
  attachments: ChatAttachment[];
  usage: LlmUsage;
  cachedPromptTokens: number;
  llmLatencyMs: number;
  iterations: number;
  /** true si en este turno el modelo tenía herramientas que dejan una tarjeta. */
  canPropose: boolean;
  /** La respuesta que dejó escrita una herramienta: con ella termina el turno. */
  finalReply: string | null;
  /** true si ya se le avisó al modelo que anunció una tarjeta que no existe. */
  askedForTheCard: boolean;
}

function errorCodeFor(error: unknown): AgentErrorCode {
  if (error instanceof LlmUnavailableError) return 'llm_unavailable';
  if (error instanceof LlmRateLimitedError) return 'llm_rate_limited';
  if (error instanceof LlmInvalidResponseError) return 'llm_invalid_response';
  return 'internal_error';
}

/**
 * Loop de tool calling (CLI-85): LLM → tool_calls → resultados → LLM, hasta
 * que el modelo responda con texto o se alcance CHAT_MAX_TOOL_ITERATIONS
 * (default 4). Al llegar al límite se hace una última llamada sin tools para
 * forzar la respuesta. El límite protege el costo y corta loops inducidos
 * por prompt injection.
 *
 * Si una tool deja una propuesta para confirmar (una tarjeta), el turno
 * termina ahí con un texto fijo, sin volver al modelo: no puede afirmar que
 * algo quedó hecho cuando todavía falta el toque del doctor.
 *
 * Cualquier falla del LLM termina en una respuesta de fallback fija, sin
 * detalle técnico para el usuario (el código queda en `errorCode`).
 */
@Injectable()
export class AgentRunner {
  private readonly logger = new Logger(AgentRunner.name);

  constructor(
    @Inject(LlmProvider) private readonly llm: ILlmProvider,
    @Inject(ToolExecutionPort) private readonly tools: IToolExecutionPort,
  ) {}

  async run(input: AgentRunInput): Promise<AgentRunResult> {
    const maxIterations = readEnvInt(
      'CHAT_MAX_TOOL_ITERATIONS',
      DEFAULT_MAX_TOOL_ITERATIONS,
    );
    const toolDefinitions = this.tools.definitionsFor(
      input.actor,
      input.context,
    );
    const messages: LlmMessage[] = [...input.history];
    const state: RunState = {
      toolNames: [],
      toolCalls: [],
      links: [],
      attachments: [],
      usage: { promptTokens: 0, completionTokens: 0 },
      cachedPromptTokens: 0,
      llmLatencyMs: 0,
      iterations: 0,
      canPropose: toolDefinitions.some((tool) => isProposalTool(tool.name)),
      finalReply: null,
      askedForTheCard: false,
    };

    try {
      while (state.iterations < maxIterations) {
        const response = await this.callLlm(state, {
          system: input.system,
          messages,
          tools: toolDefinitions,
        });
        if (response.toolCalls.length === 0) {
          if (!this.announcesMissingCard(response.content, state)) {
            return this.finish(response.content, state, input.locale);
          }
          // Anunció una tarjeta sin llamar a la herramienta: se le avisa y
          // tiene una oportunidad más de llamarla (una sola por turno).
          state.askedForTheCard = true;
          messages.push(
            { role: 'assistant', content: response.content },
            { role: 'user', content: NO_CARD_YET },
          );
          continue;
        }
        state.iterations++;
        messages.push({
          role: 'assistant',
          content: response.content,
          toolCalls: response.toolCalls,
        });
        for (const [index, call] of response.toolCalls.entries()) {
          messages.push({
            role: 'tool',
            toolCallId: call.id,
            content: await this.runTool(input, call, index, state),
          });
        }
        // Una tarjeta para confirmar, o una herramienta que ya trae la
        // respuesta: el turno termina aquí, sin otra llamada al modelo.
        if (state.attachments.some(isActionProposal) || state.finalReply) {
          return this.finish(null, state, input.locale);
        }
      }

      const final = await this.callLlm(state, {
        system: input.system,
        messages,
        tools: [],
      });
      return this.finish(final.content, state, input.locale);
    } catch (error) {
      const errorCode = errorCodeFor(error);
      if (errorCode === 'internal_error') {
        this.logger.error('Error inesperado en el agente', error);
      }
      return this.result(fallbackReply(input.locale), state, errorCode);
    }
  }

  private async callLlm(
    state: RunState,
    request: LlmRequest,
  ): Promise<LlmResponse> {
    const started = Date.now();
    try {
      const response = await this.llm.chat(request);
      if (response.usage) {
        state.usage.promptTokens += response.usage.promptTokens;
        state.usage.completionTokens += response.usage.completionTokens;
        state.cachedPromptTokens += response.usage.cachedPromptTokens ?? 0;
      }
      return response;
    } finally {
      state.llmLatencyMs += Date.now() - started;
    }
  }

  private async runTool(
    input: AgentRunInput,
    call: LlmToolCall,
    index: number,
    state: RunState,
  ): Promise<string> {
    // Cada tool_call id necesita su mensaje `tool`, aunque no se ejecute.
    if (index >= MAX_TOOL_CALLS_PER_ITERATION) {
      return JSON.stringify({ error: 'too_many_tool_calls' });
    }
    state.toolNames.push(call.name);
    const started = Date.now();
    const result = await this.tools.execute(
      input.actor,
      call,
      input.context,
      input.audit,
    );
    state.toolCalls.push({
      name: result.toolName,
      status: result.status,
      ms: Date.now() - started,
    });
    mergeLinks(state.links, result.links);
    mergeAttachments(state.attachments, result.attachments);
    state.finalReply ??= result.finalReply ?? null;
    return result.content;
  }

  /**
   * true si el modelo escribió que hay una tarjeta para confirmar sin haber
   * dejado ninguna, y todavía no se le avisó. Visto en los evals: después de
   * consultar al paciente, escribía la nota de la propuesta en vez de llamar
   * a la herramienta, y el doctor tenía que pedirlo otra vez.
   */
  private announcesMissingCard(
    content: string | null,
    state: RunState,
  ): boolean {
    return (
      state.canPropose &&
      !state.askedForTheCard &&
      !state.attachments.some(isActionProposal) &&
      content !== null &&
      claimsProposal(content)
    );
  }

  private finish(
    content: string | null,
    state: RunState,
    locale: ChatLocale | undefined,
  ): AgentRunResult {
    const proposals = state.attachments.filter(isActionProposal).length;
    if (proposals > 0) {
      return this.result(actionReply(locale, proposals), state, null);
    }
    if (state.finalReply) {
      return this.result(state.finalReply, state, null);
    }
    // Sin tarjeta en este turno, un texto que la anuncia es un invento del
    // modelo (lo copió del historial): se cambia por uno que no engaña.
    if (state.canPropose && content && claimsProposal(content)) {
      return this.result(noProposalReply(locale), state, null);
    }
    const reply = this.cleanReply(content, state);
    if (!reply && state.attachments.length > 0) {
      return this.result(qrOnlyReply(locale), state, null);
    }
    if (!reply && state.links.length > 0) {
      return this.result(linkOnlyReply(locale), state, null);
    }
    if (!reply) {
      return this.result(fallbackReply(locale), state, 'empty_response');
    }
    const guarded = guardOutput(reply, locale);
    if (guarded.action === 'blocked') {
      // Una respuesta bloqueada no lleva links: no se sabe qué prometía. El
      // QR tampoco: si quedó pendiente, el próximo pedido lo vuelve a mostrar.
      state.links = [];
      state.attachments = [];
    }
    return this.result(guarded.reply, state, null, guarded.action);
  }

  /**
   * El texto del modelo sin lo que no puede prometer: URLs (los links los
   * pone el backend) y, si el turno no dejó ningún botón ni tarjeta, las
   * frases que anuncian uno.
   */
  private cleanReply(content: string | null, state: RunState): string {
    const reply = content ? removeUrls(content) : '';
    return state.links.length === 0 && state.attachments.length === 0
      ? withoutLinkAnnouncements(reply)
      : reply;
  }

  private result(
    reply: string,
    state: RunState,
    errorCode: AgentErrorCode | null,
    guardAction: OutputGuardAction = 'none',
  ): AgentRunResult {
    return {
      reply,
      // Con fallback no se muestran links ni el QR: la respuesta no los
      // menciona (un QR ya generado queda pendiente y se vuelve a mostrar).
      links: errorCode ? [] : state.links,
      attachments: errorCode ? [] : state.attachments,
      toolNames: state.toolNames,
      toolCalls: state.toolCalls,
      usage: state.usage,
      cachedPromptTokens: state.cachedPromptTokens,
      llmLatencyMs: state.llmLatencyMs,
      iterations: state.iterations,
      errorCode,
      guardAction,
    };
  }
}
