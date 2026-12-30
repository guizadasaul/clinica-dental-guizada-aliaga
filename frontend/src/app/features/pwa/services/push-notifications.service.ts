import { HttpClient } from '@angular/common/http';
import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../../environments/environment';
import { AuthService } from '../../../auth/application/auth.service';
import type { PushConfig, PushTestResult } from '../models/push-config.model';
import type {
  DeletePushSubscriptionRequest,
  SavePushSubscriptionRequest,
} from '../models/push-subscription.request';
import { PwaInstallService } from './pwa-install.service';

/**
 * - `checking`: todavía no se sabe; dura lo que tarda la API en responder.
 * - `unavailable`: este navegador no tiene avisos, o la API los tiene apagados.
 * - `needs-install`: iPhone en un navegador, sea cual sea; los avisos llegan
 *   solo a la app instalada.
 * - `needs-update`: la app instalada en un iPhone anterior a iOS 16.4.
 * - `off` / `on`: se pueden activar / ya están activos para esta cuenta aquí.
 * - `blocked`: la persona negó el permiso; se cambia en los ajustes del teléfono.
 */
export type PushStatus =
  'checking' | 'unavailable' | 'needs-install' | 'needs-update' | 'off' | 'on' | 'blocked';

/** Qué cambio no se pudo hacer, para decirlo en pantalla. */
export type PushFailure = 'enable' | 'disable';

/** Quién activó los avisos en este dispositivo (users.id). */
export const PUSH_OWNER_KEY = 'cga-push-owner';

/**
 * Lo que se espera a que el navegador responda. La suscripción depende del
 * service worker: si no llega a instalarse (sin conexión, sin espacio), la
 * promesa no termina nunca y el botón quedaría en «Activando…».
 */
export const PUSH_TIMEOUT_MS = 20_000;

/** Al cerrar sesión se espera menos: la persona ya se está yendo. */
export const PUSH_FORGET_TIMEOUT_MS = 5_000;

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

  readonly status = signal<PushStatus>('checking');
  readonly busy = signal(false);
  /** Lo último que se intentó y no se pudo; null si salió bien. */
  readonly failure = signal<PushFailure | null>(null);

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
    const unsupported = this.unsupportedStatus();
    if (unsupported) {
      this.status.set(unsupported);
      return;
    }
    const config = await this.loadConfig();
    if (this.userId !== userId) {
      // La sesión cambió mientras respondía la API: ya se está leyendo de nuevo.
      return;
    }
    if (!config?.enabled || !config.publicKey) {
      this.status.set('unavailable');
      return;
    }
    const permission = this.permission();
    if (permission === 'denied') {
      this.status.set('blocked');
      return;
    }
    // Sin permiso no puede haber suscripción: se sabe sin esperar al service
    // worker, que en la primera visita tarda en instalarse.
    if (permission !== 'granted' || !this.ownerIs(userId)) {
      this.status.set('off');
      return;
    }
    this.keepStorage();
    const current = await this.deviceSubscription(config.publicKey);
    if (this.userId !== userId) {
      return;
    }
    if (!current) {
      this.status.set('off');
      return;
    }
    // Endpoint rotado, claves nuevas o un alta que no llegó: el upsert lo arregla.
    await this.save(current).catch(() => undefined);
    if (this.userId === userId) {
      this.status.set('on');
    }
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
    this.failure.set(null);
    try {
      // Antes que nada y en el mismo toque: Safari y Firefox solo muestran la
      // ventana del permiso si se pide justo después de tocar.
      const permission = await this.askPermission();
      if (permission !== 'granted') {
        this.status.set(permission === 'denied' ? 'blocked' : 'off');
        return this.status();
      }
      const subscription = await withTimeout(this.subscribe(config.publicKey));
      await this.save(subscription);
      localStorage.setItem(PUSH_OWNER_KEY, userId);
      this.keepStorage();
      this.status.set('on');
    } catch {
      this.status.set('off');
      this.failure.set('enable');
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
    this.failure.set(null);
    try {
      await this.forgetOnServer();
      await withTimeout(this.swPush.unsubscribe()).catch(() => undefined);
      localStorage.removeItem(PUSH_OWNER_KEY);
      this.status.set('off');
    } catch {
      this.failure.set('disable');
    } finally {
      this.busy.set(false);
    }
  }

  /** ¿A esta cuenta le llegan avisos en este dispositivo? */
  receivesHere(): boolean {
    const userId = this.auth.currentUser()?.id;
    return (
      !!userId &&
      this.ownerIs(userId) &&
      this.unsupportedStatus() === null &&
      this.permission() === 'granted'
    );
  }

  /**
   * Antes de cerrar sesión: este dispositivo deja de recibir avisos de la
   * cuenta. Mira quién los activó y no el estado en pantalla, que puede no
   * haber cargado todavía. Si la API no responde, se borran del teléfono.
   */
  async forgetDevice(): Promise<void> {
    const owner = localStorage.getItem(PUSH_OWNER_KEY);
    const userId = this.auth.currentUser()?.id ?? null;
    if (!owner || (userId && owner !== userId) || this.unsupportedStatus()) {
      return;
    }
    try {
      await withTimeout(this.forgetOnServer(), PUSH_FORGET_TIMEOUT_MS);
    } catch {
      await withTimeout(this.swPush.unsubscribe(), PUSH_FORGET_TIMEOUT_MS).catch(() => undefined);
    }
    this.status.set('off');
  }

  /** «Enviar aviso de prueba». Devuelve a cuántos dispositivos llegó. */
  async sendTest(): Promise<number> {
    const result = await firstValueFrom(this.http.post<PushTestResult>(`${this.base}/test`, {}));
    return result.delivered;
  }

  /**
   * La suscripción de este dispositivo. Si el teléfono la perdió pero el
   * permiso sigue dado, se crea otra: la persona no los apagó.
   */
  private async deviceSubscription(publicKey: string): Promise<PushSubscription | null> {
    try {
      const current = await this.currentSubscription();
      return current ?? (await withTimeout(this.subscribe(publicKey)));
    } catch {
      return null;
    }
  }

  /**
   * Le pide al teléfono que no borre los datos de la app cuando le falta
   * espacio: ahí están la sesión y los avisos.
   */
  private keepStorage(): void {
    void navigator.storage?.persist?.().catch(() => undefined);
  }

  private async loadConfig(): Promise<PushConfig | null> {
    this.config ??= await firstValueFrom(this.http.get<PushConfig>(`${this.base}/config`)).catch(
      () => null,
    );
    return this.config;
  }

  /**
   * Por qué este navegador no puede tener avisos, o null si puede. No alcanza
   * con mirar el service worker: en el iPhone, Safari, Chrome y los demás lo
   * tienen, pero los avisos (`PushManager` y `Notification`) existen solo en
   * la app instalada.
   */
  private unsupportedStatus(): PushStatus | null {
    if (this.install.needsManualInstall()) {
      return 'needs-install';
    }
    if (!this.swPush.isEnabled) {
      return 'unavailable';
    }
    if (typeof PushManager === 'undefined' || typeof Notification === 'undefined') {
      return this.install.isIos ? 'needs-update' : 'unavailable';
    }
    return null;
  }

  private async askPermission(): Promise<NotificationPermission> {
    const permission = this.permission();
    return permission === 'default' ? Notification.requestPermission() : permission;
  }

  /** La suscripción de este dispositivo; falla si el navegador no responde. */
  private currentSubscription(): Promise<PushSubscription | null> {
    return withTimeout(firstValueFrom(this.swPush.subscription));
  }

  /**
   * Si el dispositivo ya tenía una suscripción con otra clave (se cambiaron
   * las claves VAPID), el navegador no deja crear otra: se borra y se repite.
   */
  private async subscribe(serverPublicKey: string): Promise<PushSubscription> {
    try {
      return await this.swPush.requestSubscription({ serverPublicKey });
    } catch {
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
    await firstValueFrom(
      this.http.post<void>(`${this.base}/subscriptions`, body).pipe(timeout(PUSH_TIMEOUT_MS)),
    );
  }

  private async forgetOnServer(): Promise<void> {
    const current = await this.currentSubscription();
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

/** Falla si el navegador no responde a tiempo, en vez de esperar para siempre. */
function withTimeout<T>(work: Promise<T>, limitMs = PUSH_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('El navegador no respondió')), limitMs);
  });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}
