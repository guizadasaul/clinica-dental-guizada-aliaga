import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ChatRepository } from '../domain/ChatRepository';
import type { ChatRepository as IChatRepository } from '../domain/ChatRepository';
import { ChannelIdentityRepository } from '../domain/ChannelIdentity';
import type { ChannelIdentityRepository as IChannelIdentityRepository } from '../domain/ChannelIdentity';
import { readEnvInt } from '../../shared/env.util';
import { ChannelLinkingService } from './channel-linking.service';
import { ChatActionsService } from './chat-actions.service';

const DAY_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_CHAT_RETENTION_DAYS = 30;

/**
 * Retención de conversaciones (CLI-84): una vez por día borra las sesiones
 * sin actividad hace más de CHAT_RETENTION_DAYS (default 30). Los mensajes
 * caen por ON DELETE CASCADE. ScheduleModule.forRoot() ya está registrado en
 * PaymentsModule y descubre los @Cron de toda la app.
 *
 * En la misma pasada ordena las propuestas del asistente: vence las que
 * nadie confirmó y borra las que tienen más de un año. Ese registro dura más
 * que la conversación a propósito: es el rastro de quién cambió qué.
 * Y revoca los números vinculados sin uso (CHAT_LINK_MAX_IDLE_DAYS).
 */
@Injectable()
export class ChatRetentionScheduler {
  private readonly logger = new Logger(ChatRetentionScheduler.name);

  constructor(
    @Inject(ChatRepository) private readonly chatRepo: IChatRepository,
    @Inject(ChannelIdentityRepository)
    private readonly identityRepo: IChannelIdentityRepository,
    private readonly actions: ChatActionsService,
    private readonly linking: ChannelLinkingService,
  ) {}

  @Cron('0 30 3 * * *', { timeZone: 'America/La_Paz' })
  async purgeExpired(now: Date = new Date()): Promise<number> {
    const days = readEnvInt('CHAT_RETENTION_DAYS', DEFAULT_CHAT_RETENTION_DAYS);
    const cutoff = new Date(now.getTime() - days * DAY_MS);
    const deleted = await this.chatRepo.deleteInactiveSince(cutoff);
    if (deleted > 0) {
      this.logger.log(
        `Retención del chatbot: ${deleted} conversación(es) borrada(s)`,
      );
    }
    // Códigos e intentos de vinculación (CLI-100): solo sirven unos minutos
    // (código) o una hora (límite de intentos); se guardan un día.
    await this.identityRepo.purgeLinkDataBefore(
      new Date(now.getTime() - DAY_MS),
    );
    await this.actions.purge(now);
    // Un número vinculado que nadie usa deja de valer (las telefónicas los
    // reasignan): así tampoco figura como vinculado en el perfil.
    const idle = await this.linking.revokeIdle(now);
    if (idle > 0) {
      this.logger.log(
        `Vínculos de WhatsApp vencidos por falta de uso: ${idle}`,
      );
    }
    return deleted;
  }
}
