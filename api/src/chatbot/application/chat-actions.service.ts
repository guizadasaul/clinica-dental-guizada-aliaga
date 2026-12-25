import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { readEnvInt } from '../../shared/env.util';
import { toProposalAttachment } from '../domain/ChatAction';
import type {
  ChatAction,
  ChatActionKind,
  ChatActionOutcome,
  ChatActionSummary,
} from '../domain/ChatAction';
import {
  CHAT_ACTION_HANDLERS,
  InvalidActionPayloadError,
} from '../domain/ChatActionHandler';
import type { ChatActionHandler } from '../domain/ChatActionHandler';
import { ChatActionRepository } from '../domain/ChatActionRepository';
import type { ChatActionRepository as IChatActionRepository } from '../domain/ChatActionRepository';
import type { ChatActor } from '../domain/ChatActor';
import type { ActionProposalAttachment } from '../domain/ChatAttachment';
import { ChatChannel } from '../domain/ChatChannel';
import { ToolOutputWithLinks } from '../domain/ChatLink';
import type { ChatLink } from '../domain/ChatLink';
import type { ChatLocale } from '../domain/ChatLocale';
import type { ToolContext } from '../domain/ToolContext';
import { KIND_TEXTS, OUTCOME, tr } from './action-texts';
import { ChatAuditLogger } from './chat-audit.logger';
import { PROPOSAL_NOTE_PREFIX } from './reply-links';
import { isFeatureEnabled } from './tool-features';
import { sanitizeToolOutput } from './tool-output.sanitizer';

export const DEFAULT_ACTION_TTL_MINUTES = 10;
/** Propuestas sin confirmar que puede tener un doctor a la vez. */
export const MAX_PENDING_ACTIONS = 3;
/** Una acción que sigue "guardando" después de esto quedó a medias (la API se reinició). */
export const INTERRUPTED_AFTER_MS = 5 * 60_000;
export const DEFAULT_ACTION_RETENTION_DAYS = 365;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;
const RESULT_MESSAGE_MAX = 300;

export interface ProposalInput {
  kind: ChatActionKind;
  patientId: string | null;
  /** Exactamente lo que recibirá el manejador al confirmar. */
  payload: Record<string, unknown>;
  summary: ChatActionSummary;
}

/** Una línea de contexto para el turno siguiente: qué se propuso y en qué quedó. */
export interface ActionHistoryNote {
  at: Date;
  text: string;
}

/** Lo que el chat del doctor necesita al abrirse. */
export interface ChatActionsState {
  /**
   * Con el interruptor apagado el asistente solo consulta: el chat no ofrece
   * agendar ni cambiar nada (ni en el saludo ni en los atajos).
   */
  enabled: boolean;
  /** Las tarjetas que todavía puede confirmar: una recarga vacía la conversación. */
  pending: ActionProposalAttachment[];
  /**
   * Solo viene si el administrador le dio su permiso en el asistente: el
   * chat le cuenta que también puede preguntar por la clínica entera.
   */
  adminAccess?: true;
}

/** Códigos que una herramienta de propuesta le devuelve al modelo cuando no puede proponer. */
export const PROPOSAL_UNAVAILABLE = { error: 'actions_unavailable' };

const UNAVAILABLE =
  'Las acciones del asistente no están disponibles en este momento';
const REJECTION_STATUSES: ReadonlySet<number> = new Set([400, 409, 422]);
const NOT_FOUND_STATUS = 404;

/** «Ya tienes una cita en ese horario. No se guardó nada.» */
function withNothingSaved(reason: string, locale: ChatLocale): string {
  const sentence = /[.!?]$/.test(reason) ? reason : `${reason}.`;
  return `${sentence} ${tr(OUTCOME.nothingSaved, locale)}`;
}

function rejectionText(error: HttpException): string {
  const response = error.getResponse();
  if (typeof response === 'string') return response;
  const message = (response as { message?: unknown }).message;
  if (Array.isArray(message)) return message.join('. ');
  return typeof message === 'string' ? message : error.message;
}

/**
 * Propuestas del asistente. Es el único camino por el que el chat cambia
 * datos, y lo hace en dos tiempos:
 *
 * 1. `propose` (lo llama una herramienta): guarda QUÉ se haría y devuelve la
 *    tarjeta. No toca nada del negocio.
 * 2. `confirm` (lo llama el doctor con su sesión, por HTTP): reclama la
 *    propuesta de forma atómica y ejecuta el manejador, que llama al mismo
 *    servicio que el panel.
 *
 * El modelo no participa del segundo paso: ni un mensaje ni un texto guardado
 * en la ficha de un paciente pueden confirmar nada.
 */
@Injectable()
export class ChatActionsService {
  private readonly logger = new Logger(ChatActionsService.name);
  private readonly handlers = new Map<ChatActionKind, ChatActionHandler>();

  constructor(
    @Inject(ChatActionRepository) private readonly repo: IChatActionRepository,
    @Inject(CHAT_ACTION_HANDLERS) handlers: ChatActionHandler[],
    private readonly audit: ChatAuditLogger,
  ) {
    for (const handler of handlers) {
      if (this.handlers.has(handler.kind)) {
        throw new Error(`Manejador registrado dos veces: ${handler.kind}`);
      }
      this.handlers.set(handler.kind, handler);
    }
  }

  /**
   * Guarda la propuesta y devuelve su tarjeta. Vuelve a comprobar por su
   * cuenta lo que ya comprobó la matriz de permisos (rol, web, sesión):
   * ninguna herramienta puede proponer por un camino no previsto.
   */
  async propose(
    actor: ChatActor,
    context: ToolContext,
    input: ProposalInput,
  ): Promise<ToolOutputWithLinks | typeof PROPOSAL_UNAVAILABLE> {
    if (
      actor.kind !== 'user' ||
      actor.role !== UserRole.ODONTOLOGIST ||
      context.channel !== ChatChannel.WEB ||
      context.assurance !== 'session' ||
      !context.sessionId ||
      !isFeatureEnabled('actions') ||
      !this.isKindEnabled(input.kind)
    ) {
      return PROPOSAL_UNAVAILABLE;
    }
    const now = new Date();
    await this.repo.expireStale(now, actor.userId);
    // Si ya hay demasiadas sin confirmar, cae la más vieja: nada se pierde
    // (no se había guardado) y las tarjetas viejas no bloquean el trabajo.
    const pending = await this.repo.findPendingForUser(actor.userId, now);
    const overflow = pending.length - (MAX_PENDING_ACTIONS - 1);
    for (const stale of pending.slice(0, Math.max(0, overflow))) {
      await this.repo.discard(stale.id, actor.userId, now);
    }

    const ttlMinutes = readEnvInt(
      'CHAT_ACTION_TTL_MINUTES',
      DEFAULT_ACTION_TTL_MINUTES,
    );
    const action = await this.repo.create({
      userId: actor.userId,
      sessionId: context.sessionId,
      channel: context.channel,
      kind: input.kind,
      patientId: input.patientId,
      payload: input.payload,
      summary: input.summary,
      locale: context.locale,
      expiresAt: new Date(now.getTime() + ttlMinutes * MINUTE_MS),
      requestId: context.requestId,
    });
    this.audit.action({
      requestId: context.requestId,
      userId: actor.userId,
      kind: action.kind,
      step: 'proposed',
      code: null,
    });
    return new ToolOutputWithLinks(
      {
        status: 'awaiting_confirmation',
        saved: false,
        note: 'Todavía NO está guardado: el doctor tiene que confirmarlo en la tarjeta.',
      },
      [],
      [toProposalAttachment(action)],
    );
  }

  /**
   * Ejecuta una propuesta propia. Idempotente: confirmar dos veces devuelve
   * el mismo resultado y la acción se ejecuta una sola vez.
   */
  async confirm(
    user: User,
    actionId: string,
    requestId: string | null = null,
  ): Promise<ChatActionOutcome> {
    this.ensureEnabled();
    this.ensureDoctor(user);
    const now = new Date();
    const action = await this.requireOwn(actionId, user.id);
    if (action.status !== 'pending') {
      return this.outcomeOf(action);
    }
    if (!this.isKindEnabled(action.kind)) {
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
    if (action.expiresAt.getTime() <= now.getTime()) {
      await this.repo.expireStale(now, user.id);
      return this.outcome('expired', action.locale);
    }
    if (!(await this.repo.claim(action.id, user.id, now))) {
      // Otra petición la reclamó, la descartó o venció entre medio.
      return this.outcomeOf(await this.requireOwn(actionId, user.id));
    }
    return this.execute(action, user, requestId);
  }

  /** Descarta una propuesta propia que sigue pendiente. */
  async discard(
    user: User,
    actionId: string,
    requestId: string | null = null,
  ): Promise<ChatActionOutcome> {
    this.ensureDoctor(user);
    const action = await this.requireOwn(actionId, user.id);
    if (action.status !== 'pending') {
      return this.outcomeOf(action);
    }
    const discarded = await this.repo.discard(action.id, user.id, new Date());
    if (!discarded) {
      return this.outcomeOf(await this.requireOwn(actionId, user.id));
    }
    this.audit.action({
      requestId,
      userId: user.id,
      kind: action.kind,
      step: 'discarded',
      code: null,
    });
    return this.outcome('discarded', action.locale);
  }

  /**
   * Al borrar una conversación, lo que quedó sin confirmar en ella se
   * descarta: una tarjeta de un chat borrado no vuelve a aparecer al abrirlo
   * de nuevo. Sin `sessionId`, las de todas sus conversaciones.
   */
  async discardPending(userId: string, sessionId?: string): Promise<number> {
    const now = new Date();
    const pending = await this.repo.findPendingForUser(userId, now);
    let discarded = 0;
    for (const action of pending) {
      if (sessionId && action.sessionId !== sessionId) continue;
      if (await this.repo.discard(action.id, userId, now)) {
        discarded++;
        this.audit.action({
          requestId: null,
          userId,
          kind: action.kind,
          step: 'discarded',
          code: 'conversation_deleted',
        });
      }
    }
    return discarded;
  }

  /** Si el doctor puede proponer desde el chat y lo que quedó esperándolo. */
  async state(user: User): Promise<ChatActionsState> {
    return {
      enabled: isFeatureEnabled('actions'),
      pending: await this.listPending(user),
      ...(user.role === UserRole.ODONTOLOGIST && user.chatAdminAccess
        ? { adminAccess: true as const }
        : {}),
    };
  }

  /** Las tarjetas que el doctor todavía puede confirmar (se recuperan al abrir el chat). */
  async listPending(user: User): Promise<ActionProposalAttachment[]> {
    this.ensureDoctor(user);
    if (!isFeatureEnabled('actions')) {
      return [];
    }
    const pending = await this.repo.findPendingForUser(user.id, new Date());
    return pending
      .filter((action) => this.isKindEnabled(action.kind))
      .map(toProposalAttachment);
  }

  /**
   * Qué se propuso en la conversación y en qué quedó, para el contexto del
   * turno siguiente. Se calcula al momento (el estado cambia fuera del chat,
   * al confirmar) y nunca lleva ids.
   */
  async historyNotes(
    sessionId: string,
    since: Date,
    now: Date = new Date(),
  ): Promise<ActionHistoryNote[]> {
    const actions = await this.repo.findForSessionSince(sessionId, since);
    return actions.map((action) => ({
      at: action.createdAt,
      text: this.noteFor(action, now),
    }));
  }

  /** Mantenimiento diario: vence, cierra las que quedaron a medias y borra las viejas. */
  async purge(now: Date = new Date()): Promise<number> {
    await this.repo.expireStale(now);
    await this.repo.failInterrupted(
      new Date(now.getTime() - INTERRUPTED_AFTER_MS),
      now,
    );
    const days = readEnvInt(
      'CHAT_ACTION_RETENTION_DAYS',
      DEFAULT_ACTION_RETENTION_DAYS,
    );
    return this.repo.deleteResolvedBefore(
      new Date(now.getTime() - days * DAY_MS),
    );
  }

  private async execute(
    action: ChatAction,
    user: User,
    requestId: string | null,
  ): Promise<ChatActionOutcome> {
    const handler = this.handlers.get(action.kind);
    try {
      if (!handler || !action.payload) {
        throw new InvalidActionPayloadError(action.kind);
      }
      const result = await handler.execute(
        { userId: user.id, authUserId: user.authUserId, locale: action.locale },
        action.payload,
      );
      await this.repo.resolve(action.id, {
        status: 'done',
        resultCode: 'ok',
        resultMessage: action.summary.doneMessage,
        resultRef: result.ref,
        resolvedAt: new Date(),
      });
      this.audit.action({
        requestId,
        userId: user.id,
        kind: action.kind,
        step: 'confirmed',
        code: 'ok',
      });
      return {
        status: 'done',
        message: action.summary.doneMessage,
        links: result.links,
        ...(result.attachments?.length && { attachments: result.attachments }),
      };
    } catch (error) {
      const failure = this.failureOf(error, action);
      await this.repo.resolve(action.id, {
        status: 'failed',
        resultCode: failure.code,
        resultMessage: failure.message.slice(0, RESULT_MESSAGE_MAX),
        resultRef: null,
        resolvedAt: new Date(),
      });
      this.audit.action({
        requestId,
        userId: user.id,
        kind: action.kind,
        step: 'failed',
        code: failure.code,
      });
      return {
        status: 'failed',
        message: failure.message,
        links: this.manualLinks(action),
      };
    }
  }

  /** El botón de una tarjeta que no se pudo guardar: dónde hacerlo a mano. */
  private manualLinks(action: ChatAction): ChatLink[] {
    const handler = this.handlers.get(action.kind);
    return handler ? [handler.manualLink(action.locale, action.payload)] : [];
  }

  /**
   * Lo que el servicio rechazó por una regla del negocio se le muestra al
   * doctor tal cual (es el mismo texto del panel). Un 404 lleva ids, así que
   * va un texto propio. Cualquier otra cosa es un error inesperado: no se
   * afirma que no se guardó, porque no se sabe.
   */
  private failureOf(
    error: unknown,
    action: ChatAction,
  ): { code: string; message: string } {
    if (error instanceof HttpException) {
      const status = error.getStatus();
      if (REJECTION_STATUSES.has(status)) {
        return {
          code: 'rejected',
          message: withNothingSaved(rejectionText(error), action.locale),
        };
      }
      if (status === NOT_FOUND_STATUS) {
        return { code: 'gone', message: tr(OUTCOME.gone, action.locale) };
      }
    }
    this.logger.error(`La acción ${action.kind} falló al confirmar`, error);
    return {
      code:
        error instanceof InvalidActionPayloadError
          ? 'invalid_payload'
          : 'unexpected',
      message: tr(OUTCOME.unexpected, action.locale),
    };
  }

  private noteFor(action: ChatAction, now: Date): string {
    // Cada valor por separado: son textos que escribió el doctor o salieron
    // de la base, y vuelven al modelo.
    const lines = sanitizeToolOutput(action.summary.lines) as {
      label: string;
      value: string;
    }[];
    const detail = lines.map((l) => `${l.label}: ${l.value}`).join('; ');
    return `${PROPOSAL_NOTE_PREFIX} ${action.summary.title}. ${detail}. Estado: ${this.statusNote(action, now)}.]`;
  }

  private statusNote(action: ChatAction, now: Date): string {
    switch (action.status) {
      case 'done':
        return (
          KIND_TEXTS[action.kind].history ??
          'confirmada por el doctor y guardada'
        );
      case 'discarded':
        return 'descartada por el doctor, no se guardó';
      case 'expired':
        return 'venció sin confirmar, no se guardó';
      case 'failed':
        return 'el doctor confirmó pero no se pudo guardar';
      case 'executing':
        return 'guardándose';
      default:
        return action.expiresAt.getTime() <= now.getTime()
          ? 'venció sin confirmar, no se guardó'
          : 'esperando que el doctor confirme en la tarjeta, todavía no se guardó';
    }
  }

  private outcomeOf(action: ChatAction): ChatActionOutcome {
    if (action.status === 'done' || action.status === 'failed') {
      return {
        status: action.status,
        message:
          action.resultMessage ??
          (action.status === 'done'
            ? action.summary.doneMessage
            : tr(OUTCOME.unexpected, action.locale)),
        links: action.status === 'failed' ? this.manualLinks(action) : [],
      };
    }
    return this.outcome(action.status, action.locale);
  }

  private outcome(
    status: 'pending' | 'executing' | 'discarded' | 'expired',
    locale: ChatLocale,
  ): ChatActionOutcome {
    return { status, message: tr(OUTCOME[status], locale), links: [] };
  }

  /** Mismo 404 para "no existe" y "es de otro doctor": no se confirma qué ids existen. */
  private async requireOwn(
    actionId: string,
    userId: string,
  ): Promise<ChatAction> {
    const action = await this.repo.findForUser(actionId, userId);
    if (!action) {
      throw new NotFoundException('Propuesta no encontrada');
    }
    return action;
  }

  /** El controlador ya exige el rol; acá va otra vez por si alguien llama al servicio desde otro lado. */
  private ensureDoctor(user: User): void {
    if (user.role !== UserRole.ODONTOLOGIST || !user.isActive) {
      throw new ForbiddenException(
        'No tienes permiso para realizar esta acción',
      );
    }
  }

  private ensureEnabled(): void {
    if (!isFeatureEnabled('actions')) {
      throw new ServiceUnavailableException(UNAVAILABLE);
    }
  }

  /** true si ese tipo tiene manejador y, si pide otro interruptor, está encendido. */
  private isKindEnabled(kind: ChatActionKind): boolean {
    const handler = this.handlers.get(kind);
    return (
      handler !== undefined &&
      (handler.requires === undefined || isFeatureEnabled(handler.requires))
    );
  }
}
