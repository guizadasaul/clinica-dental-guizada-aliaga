import { Injectable, Logger } from '@nestjs/common';
import webpush, { WebPushError } from 'web-push';
import type { IPushSender, PushSendResult } from '../../domain/PushSender.js';
import type { PushMessage } from '../../domain/PushMessage.js';
import type { PushSubscription } from '../../domain/PushSubscription.js';

interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Un aviso que no se entregó en un día ya no sirve (recordatorio de ayer). */
const TTL_SECONDS = 24 * 60 * 60;

/**
 * Lo que espera el service worker de Angular (ngsw): muestra `notification`
 * tal cual y, al tocarla, `onActionClick.default` lleva a la sección del panel
 * (enfoca la app si ya está abierta, si no la abre).
 */
export function toNgswPayload(message: PushMessage): string {
  return JSON.stringify({
    notification: {
      title: message.title,
      body: message.body,
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      lang: 'es',
      ...(message.tag && { tag: message.tag, renotify: true }),
      data: {
        url: message.url,
        onActionClick: {
          default: {
            operation: 'navigateLastFocusedOrOpen',
            url: message.url,
          },
        },
      },
    },
  });
}

/**
 * Web Push con VAPID (sirve para Chrome/Android, Safari/iPhone, Firefox y
 * Edge). Las claves se leen en cada envío, no al arrancar: sin
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y VAPID_SUBJECT los avisos quedan
 * apagados y nada más se rompe (igual que en CI y en los e2e).
 */
@Injectable()
export class WebPushSender implements IPushSender {
  private readonly logger = new Logger(WebPushSender.name);
  private warnedBadSubject = false;

  isEnabled(): boolean {
    return this.vapid() !== null;
  }

  publicKey(): string | null {
    return this.vapid()?.publicKey ?? null;
  }

  async send(
    subscription: PushSubscription,
    message: PushMessage,
  ): Promise<PushSendResult> {
    const vapid = this.vapid();
    if (!vapid) {
      return 'failed';
    }
    try {
      await webpush.sendNotification(
        {
          endpoint: subscription.endpoint,
          keys: { p256dh: subscription.p256dh, auth: subscription.auth },
        },
        toNgswPayload(message),
        {
          vapidDetails: vapid,
          TTL: TTL_SECONDS,
          urgency: message.urgency ?? 'normal',
          timeout: 10_000,
        },
      );
      return 'sent';
    } catch (error) {
      if (
        error instanceof WebPushError &&
        (error.statusCode === 404 || error.statusCode === 410)
      ) {
        return 'gone';
      }
      const status =
        error instanceof WebPushError ? ` (HTTP ${error.statusCode})` : '';
      this.logger.warn(
        `No se pudo entregar un aviso push${status} a ${new URL(subscription.endpoint).host}`,
        error instanceof Error ? error.message : String(error),
      );
      return 'failed';
    }
  }

  private vapid(): VapidConfig | null {
    const publicKey = process.env['VAPID_PUBLIC_KEY']?.trim();
    const privateKey = process.env['VAPID_PRIVATE_KEY']?.trim();
    const subject = process.env['VAPID_SUBJECT']?.trim();
    if (!publicKey || !privateKey || !subject) {
      return null;
    }
    // Apple rechaza (403 BadJwtToken) un subject que no sea mailto: o https:.
    if (!/^(mailto:|https:\/\/)/.test(subject)) {
      if (!this.warnedBadSubject) {
        this.logger.warn(
          'VAPID_SUBJECT tiene que empezar con mailto: o https://; avisos push apagados',
        );
        this.warnedBadSubject = true;
      }
      return null;
    }
    return { publicKey, privateKey, subject };
  }
}
