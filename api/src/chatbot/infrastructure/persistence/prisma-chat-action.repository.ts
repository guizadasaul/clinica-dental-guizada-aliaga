import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../shared/prisma/prisma.service.js';
import type {
  ChatAction,
  ChatActionResolution,
  NewChatActionData,
} from '../../domain/ChatAction.js';
import type { ChatActionRepository } from '../../domain/ChatActionRepository.js';
import { ChatActionMapper } from './chat-action.mapper.js';

const RESOLVED_STATUSES = ['done', 'failed', 'discarded', 'expired'];

@Injectable()
export class PrismaChatActionRepository implements ChatActionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(data: NewChatActionData): Promise<ChatAction> {
    const record = await this.prisma.chat_actions.create({
      data: {
        user_id: data.userId,
        session_id: data.sessionId,
        channel: data.channel,
        kind: data.kind,
        patient_id: data.patientId,
        payload: data.payload as Prisma.InputJsonObject,
        summary: {
          title: data.summary.title,
          lines: data.summary.lines.map(({ label, value }) => ({
            label,
            value,
          })),
          note: data.summary.note,
          confirmLabel: data.summary.confirmLabel,
          doneMessage: data.summary.doneMessage,
        },
        locale: data.locale,
        expires_at: data.expiresAt,
        request_id: data.requestId,
      },
    });
    return ChatActionMapper.toDomain(record);
  }

  async findForUser(id: string, userId: string): Promise<ChatAction | null> {
    const record = await this.prisma.chat_actions.findFirst({
      where: { id, user_id: userId },
    });
    return record ? ChatActionMapper.toDomain(record) : null;
  }

  async findPendingForUser(userId: string, now: Date): Promise<ChatAction[]> {
    const records = await this.prisma.chat_actions.findMany({
      where: { user_id: userId, status: 'pending', expires_at: { gt: now } },
      orderBy: { created_at: 'asc' },
    });
    return records.map((record) => ChatActionMapper.toDomain(record));
  }

  async findForSessionSince(
    sessionId: string,
    since: Date,
  ): Promise<ChatAction[]> {
    const records = await this.prisma.chat_actions.findMany({
      where: { session_id: sessionId, created_at: { gte: since } },
      orderBy: { created_at: 'asc' },
    });
    return records.map((record) => ChatActionMapper.toDomain(record));
  }

  /**
   * Un solo UPDATE con todas las condiciones: Postgres deja pasar a una sola
   * de dos confirmaciones simultáneas (la otra ve la fila ya cambiada y no
   * actualiza nada).
   */
  async claim(id: string, userId: string, now: Date): Promise<boolean> {
    const { count } = await this.prisma.chat_actions.updateMany({
      where: {
        id,
        user_id: userId,
        status: 'pending',
        expires_at: { gt: now },
      },
      data: { status: 'executing' },
    });
    return count === 1;
  }

  async resolve(id: string, resolution: ChatActionResolution): Promise<void> {
    await this.prisma.chat_actions.updateMany({
      where: { id, status: 'executing' },
      data: {
        status: resolution.status,
        result_code: resolution.resultCode,
        result_message: resolution.resultMessage,
        result_ref: resolution.resultRef,
        resolved_at: resolution.resolvedAt,
        payload: Prisma.DbNull,
      },
    });
  }

  async discard(id: string, userId: string, now: Date): Promise<boolean> {
    const { count } = await this.prisma.chat_actions.updateMany({
      where: { id, user_id: userId, status: 'pending' },
      data: { status: 'discarded', resolved_at: now, payload: Prisma.DbNull },
    });
    return count === 1;
  }

  async expireStale(now: Date, userId?: string): Promise<number> {
    const { count } = await this.prisma.chat_actions.updateMany({
      where: {
        status: 'pending',
        expires_at: { lte: now },
        ...(userId ? { user_id: userId } : {}),
      },
      data: { status: 'expired', resolved_at: now, payload: Prisma.DbNull },
    });
    return count;
  }

  /**
   * Una acción solo se reclama antes de vencer: si sigue "guardando" bastante
   * después de su vencimiento, quien la ejecutaba ya no existe.
   */
  async failInterrupted(before: Date, now: Date): Promise<number> {
    const { count } = await this.prisma.chat_actions.updateMany({
      where: { status: 'executing', expires_at: { lt: before } },
      data: {
        status: 'failed',
        result_code: 'interrupted',
        resolved_at: now,
        payload: Prisma.DbNull,
      },
    });
    return count;
  }

  async deleteResolvedBefore(date: Date): Promise<number> {
    const { count } = await this.prisma.chat_actions.deleteMany({
      where: { status: { in: RESOLVED_STATUSES }, created_at: { lt: date } },
    });
    return count;
  }
}
