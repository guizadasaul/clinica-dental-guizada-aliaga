import {
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { RolesGuard } from '../../../auth/infrastructure/RolesGuard.js';
import { Roles } from '../../../auth/infrastructure/roles.decorator.js';
import { CurrentAppUser } from '../../../auth/infrastructure/CurrentAppUserDecorator.js';
import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { User } from '../../../auth/domain/User.js';
import { readEnvInt } from '../../../shared/env.util.js';
import { ChatActionsService } from '../../application/chat-actions.service.js';
import type { ChatActionsState } from '../../application/chat-actions.service.js';
import type { ChatActionOutcome } from '../../domain/ChatAction.js';
import { resolveRequestId } from './request-id.js';

const MINUTE_MS = 60_000;
const actionsThrottle = {
  default: {
    limit: () => readEnvInt('THROTTLE_CHAT_ACTIONS_PER_MINUTE', 30),
    ttl: MINUTE_MS,
  },
};

/**
 * Lo que el asistente propuso y espera al doctor. Confirmar es una petición
 * HTTP con su sesión (token de Supabase + rol + cuenta activa), no un mensaje
 * de chat: ni el modelo ni un texto guardado en una ficha pueden llegar acá.
 * El cliente manda solo el id; qué se ejecuta sale del registro guardado.
 */
@Controller('chat/actions')
@UseGuards(SupabaseAuthGuard, RolesGuard)
@Roles(UserRole.ODONTOLOGIST)
export class ChatActionsController {
  constructor(private readonly actions: ChatActionsService) {}

  /** Lo que el chat pide al cargar: si hay acciones y las tarjetas sin resolver. */
  @Get()
  state(@CurrentAppUser() appUser: User): Promise<ChatActionsState> {
    return this.actions.state(appUser);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  @Throttle(actionsThrottle)
  confirm(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') requestIdHeader?: string,
  ): Promise<ChatActionOutcome> {
    return this.actions.confirm(appUser, id, resolveRequestId(requestIdHeader));
  }

  @Post(':id/discard')
  @HttpCode(HttpStatus.OK)
  @Throttle(actionsThrottle)
  discard(
    @CurrentAppUser() appUser: User,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers('x-request-id') requestIdHeader?: string,
  ): Promise<ChatActionOutcome> {
    return this.actions.discard(appUser, id, resolveRequestId(requestIdHeader));
  }
}
