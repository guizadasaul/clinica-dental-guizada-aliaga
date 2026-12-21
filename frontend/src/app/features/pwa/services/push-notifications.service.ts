import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/application/auth.service';
import type { PushConfig, PushTestResult } from '../models/push-config.model';
import type {
  DeletePushSubscriptionRequest,
  SavePushSubscriptionRequest,
} from '../models/push-subscription.request';
import { PwaInstallService } from './pwa-install.service';

/**
 * - `unavailable`: este navegador no tiene avisos, o la API los tiene apagados.
 * - `needs-install`: iPhone en Safari; los avisos llegan solo a la app instalada.
 * - `off` / `on`: se pueden activar / ya están activos para esta cuenta aquí.
 * - `blocked`: la persona negó el permiso; se cambia en los ajustes del teléfono.
 */
export type PushStatus = 'unavailable' | 'needs-install' | 'off' | 'on' | 'blocked';

/** Quién activó los avisos en este dispositivo (users.id). */
export const PUSH_OWNER_KEY = 'cga-push-owner';

/**
 * Avisos push en este dispositivo. El permiso del sistema se pide solo
 * después de un toque (iOS lo exige). Al cerrar sesión el dispositivo deja de
 * recibir avisos de esa cuenta; si la misma cuenta vuelve a entrar, se
 * reactivan solos, pero nunca para otra cuenta sin que ella los active.
 */
@Injectable({ providedIn: 'root' })
export class PushNotificationsService {
  private readonly http = inject(HttpClient);
  private readonly swPush = inject(SwPush);
  private readonly install = inject(PwaInstallService);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.backendUrl}/notifications/push`;

  private config: PushConfig | null = null;
  private userId: string | null = null;

  readonly status = signal<PushStatus>('unavailable');
  readonly busy = signal(false);

  constructor() {
    effect(() => {
      const userId = this.auth.currentUser()?.id ?? null;
      untracked(() => void this.refresh(userId));
    });
  }

  /** Lee el estado real y, si esta cuenta ya los tenía activos, los re-sincroniza. */
  async refresh(userId: string | null = this.userId): Promise<void> {
    this.userId = userId;
    if (!userId) {
      this.status.set('unavailable');
      return;
    }
    if (!this.swPush.isEnabled) {
      this.status.set(this.install.needsManualInstall() ? 'needs-install' : 'unavailable');
      return;
    }
    const config = await this.loadConfig();
    if (!config?.enabled || !config.publicKey) {
      this.status.set('unavailable');
      return;
    }
    if (this.permission() === 'denied') {
      this.status.set('blocked');
      return;
    }
    const current = await firstValueFrom(this.swPush.subscription);
    if (current && this.permission() === 'granted' && this.ownerIs(userId)) {
      // Endpoint rotado, claves nuevas o un alta que no llegó: el upsert lo arregla.
      await this.save(current).catch(() => undefined);
      this.status.set('on');
      return;
    }
    this.status.set('off');
  }

  /** «Activar avisos». Devuelve el estado final. */
  async enable(): Promise<PushStatus> {
    const config = this.config;
    // La cuenta que tocó «Activar»: si la sesión cambia mientras el sistema
    // pide el permiso, el dueño sigue siendo ella.
    const userId = this.userId;
    if (!config?.publicKey || !userId || this.busy()) {
      return this.status();
    }
    this.busy.set(true);
    try {
      const subscription = await this.subscribe(config.publicKey);
      await this.save(subscription);
      localStorage.setItem(PUSH_OWNER_KEY, userId);
      this.status.set('on');
    } catch {
      this.status.set(this.permission() === 'denied' ? 'blocked' : 'off');
    } finally {
      this.busy.set(false);
    }
    return this.status();
  }

  /** Apagar los avisos en este dispositivo. */
  async disable(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    try {
      await this.forgetOnServer();
      await this.swPush.unsubscribe().catch(() => undefined);
      localStorage.removeItem(PUSH_OWNER_KEY);
      this.status.set('off');
    } finally {
      this.busy.set(false);
    }
  }

  /** Antes de cerrar sesión: este dispositivo deja de recibir avisos de la cuenta. */
  async forgetDevice(): Promise<void> {
    if (this.status() !== 'on') {
      return;
    }
    await this.forgetOnServer().catch(() => undefined);
    this.status.set('off');
  }

  /** «Enviar aviso de prueba». Devuelve a cuántos dispositivos llegó. */
  async sendTest(): Promise<number> {
    const result = await firstValueFrom(this.http.post<PushTestResult>(`${this.base}/test`, {}));
    return result.delivered;
  }

  private async loadConfig(): Promise<PushConfig | null> {
    if (!this.config) {
      this.config = await firstValueFrom(this.http.get<PushConfig>(`${this.base}/config`)).catch(
        () => null,
      );
    }
    return this.config;
  }

  /**
   * Si el dispositivo ya tenía una suscripción con otra clave (se cambiaron
   * las claves VAPID), el navegador no deja crear otra: se borra y se repite.
   */
  private async subscribe(serverPublicKey: string): Promise<PushSubscription> {
    try {
      return await this.swPush.requestSubscription({ serverPublicKey });
    } catch (error) {
      if (this.permission() !== 'granted') {
        throw error;
      }
      await this.swPush.unsubscribe().catch(() => undefined);
      return this.swPush.requestSubscription({ serverPublicKey });
    }
  }

  private async save(subscription: PushSubscription): Promise<void> {
    const json = subscription.toJSON();
    const body: SavePushSubscriptionRequest = {
      endpoint: subscription.endpoint,
      expirationTime: json.expirationTime ?? null,
      keys: { p256dh: json.keys?.['p256dh'] ?? '', auth: json.keys?.['auth'] ?? '' },
    };
    await firstValueFrom(this.http.post<void>(`${this.base}/subscriptions`, body));
  }

  private async forgetOnServer(): Promise<void> {
    const current = await firstValueFrom(this.swPush.subscription);
    if (!current) {
      return;
    }
    const body: DeletePushSubscriptionRequest = { endpoint: current.endpoint };
    await firstValueFrom(this.http.delete<void>(`${this.base}/subscriptions`, { body }));
  }

  private ownerIs(userId: string): boolean {
    return localStorage.getItem(PUSH_OWNER_KEY) === userId;
  }

  private permission(): NotificationPermission {
    return typeof Notification === 'undefined' ? 'default' : Notification.permission;
  }
}
