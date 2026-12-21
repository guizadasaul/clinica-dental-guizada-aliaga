import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  PushSubscriptionsService,
  type PushConfig,
} from '../../application/push-subscriptions.service.js';
import { SupabaseAuthGuard } from '../../../auth/infrastructure/SupabaseAuthGuard.js';
import { CurrentUser } from '../../../auth/infrastructure/CurrentUserDecorator.js';
import type { AuthenticatedUser } from '../../../auth/domain/AuthenticatedUser.js';
import { SavePushSubscriptionDto } from './dto/save-push-subscription.dto.js';
import { DeletePushSubscriptionDto } from './dto/delete-push-subscription.dto.js';

const MINUTE_MS = 60_000;

/** Avisos push de la app instalable (PWA): activarlos y desactivarlos. */
@Controller('notifications/push')
export class PushSubscriptionsController {
  constructor(private readonly pushSubscriptions: PushSubscriptionsService) {}

  /** Público: si los avisos están encendidos y la clave para suscribirse. */
  @Get('config')
  config(): PushConfig {
    return this.pushSubscriptions.config();
  }

  @Post('subscriptions')
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  subscribe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: SavePushSubscriptionDto,
    @Headers('user-agent') userAgent?: string,
  ): Promise<void> {
    return this.pushSubscriptions.subscribe(user.uid, {
      endpoint: dto.endpoint,
      p256dh: dto.keys.p256dh,
      auth: dto.keys.auth,
      userAgent: userAgent ?? null,
    });
  }

  @Delete('subscriptions')
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  unsubscribe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: DeletePushSubscriptionDto,
  ): Promise<void> {
    return this.pushSubscriptions.unsubscribe(user.uid, dto.endpoint);
  }

  /** «Enviar aviso de prueba»: pocas veces por minuto, para no hacer spam. */
  @Post('test')
  @UseGuards(SupabaseAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Throttle({ default: { limit: 5, ttl: MINUTE_MS } })
  sendTest(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<{ delivered: number }> {
    return this.pushSubscriptions.sendTest(user.uid);
  }
}
