import type {
  ChatAction,
  ChatActionResolution,
  ChatActionStatus,
  NewChatActionData,
} from '../../domain/ChatAction';
import type { ChatActionRepository } from '../../domain/ChatActionRepository';

const RESOLVED: ReadonlySet<ChatActionStatus> = new Set([
  'done',
  'failed',
  'discarded',
  'expired',
]);

/**
 * ChatActionRepository en memoria para los tests: las mismas reglas que el
 * adaptador de Prisma (el dueño en cada consulta, un solo reclamo por
 * propuesta), sin base de datos. Devuelve copias, como una lectura de la
 * base: lo que el servicio ya leyó no cambia cuando la fila cambia.
 */
export class InMemoryChatActionRepository implements ChatActionRepository {
  readonly actions: ChatAction[] = [];
  private created = 0;

  create(data: NewChatActionData): Promise<ChatAction> {
    this.created += 1;
    const action: ChatAction = {
      id: `00000000-0000-4000-8000-${String(this.created).padStart(12, '0')}`,
      userId: data.userId,
      sessionId: data.sessionId,
      channel: data.channel,
      kind: data.kind,
      patientId: data.patientId,
      payload: data.payload,
      summary: data.summary,
      status: 'pending',
      locale: data.locale,
      expiresAt: data.expiresAt,
      createdAt: new Date(),
      resolvedAt: null,
      resultCode: null,
      resultMessage: null,
      resultRef: null,
    };
    this.actions.push(action);
    return Promise.resolve({ ...action });
  }

  findForUser(id: string, userId: string): Promise<ChatAction | null> {
    const action = this.own(id, userId);
    return Promise.resolve(action ? { ...action } : null);
  }

  findPendingForUser(userId: string, now: Date): Promise<ChatAction[]> {
    return Promise.resolve(
      this.actions
        .filter((a) => a.userId === userId && this.isOpen(a, now))
        .map((a) => ({ ...a })),
    );
  }

  findForSessionSince(sessionId: string, since: Date): Promise<ChatAction[]> {
    return Promise.resolve(
      this.actions
        .filter(
          (a) =>
            a.sessionId === sessionId &&
            a.createdAt.getTime() >= since.getTime(),
        )
        .map((a) => ({ ...a })),
    );
  }

  claim(id: string, userId: string, now: Date): Promise<boolean> {
    const action = this.own(id, userId);
    if (!action || !this.isOpen(action, now)) {
      return Promise.resolve(false);
    }
    action.status = 'executing';
    return Promise.resolve(true);
  }

  resolve(id: string, resolution: ChatActionResolution): Promise<void> {
    const action = this.actions.find(
      (a) => a.id === id && a.status === 'executing',
    );
    if (action) {
      this.close(action, resolution.status, resolution.resolvedAt);
      action.resultCode = resolution.resultCode;
      action.resultMessage = resolution.resultMessage;
      action.resultRef = resolution.resultRef;
    }
    return Promise.resolve();
  }

  discard(id: string, userId: string, now: Date): Promise<boolean> {
    const action = this.own(id, userId);
    if (action?.status !== 'pending') {
      return Promise.resolve(false);
    }
    this.close(action, 'discarded', now);
    return Promise.resolve(true);
  }

  expireStale(now: Date, userId?: string): Promise<number> {
    const stale = this.actions.filter(
      (a) =>
        a.status === 'pending' &&
        a.expiresAt.getTime() <= now.getTime() &&
        (!userId || a.userId === userId),
    );
    for (const action of stale) {
      this.close(action, 'expired', now);
    }
    return Promise.resolve(stale.length);
  }

  failInterrupted(before: Date, now: Date): Promise<number> {
    const interrupted = this.actions.filter(
      (a) =>
        a.status === 'executing' && a.expiresAt.getTime() < before.getTime(),
    );
    for (const action of interrupted) {
      this.close(action, 'failed', now);
      action.resultCode = 'interrupted';
    }
    return Promise.resolve(interrupted.length);
  }

  deleteResolvedBefore(date: Date): Promise<number> {
    const old = this.actions.filter(
      (a) => RESOLVED.has(a.status) && a.createdAt.getTime() < date.getTime(),
    );
    for (const action of old) {
      this.actions.splice(this.actions.indexOf(action), 1);
    }
    return Promise.resolve(old.length);
  }

  private own(id: string, userId: string): ChatAction | undefined {
    return this.actions.find((a) => a.id === id && a.userId === userId);
  }

  private isOpen(action: ChatAction, now: Date): boolean {
    return (
      action.status === 'pending' && action.expiresAt.getTime() > now.getTime()
    );
  }

  /** Al cerrarse, una propuesta pierde su payload: solo queda el registro. */
  private close(action: ChatAction, status: ChatActionStatus, at: Date): void {
    action.status = status;
    action.resolvedAt = at;
    action.payload = null;
  }
}
