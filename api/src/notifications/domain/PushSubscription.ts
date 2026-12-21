/** Un dispositivo (navegador o app instalada) que aceptó recibir avisos push. */
export class PushSubscription {
  constructor(
    readonly id: string,
    readonly userId: string,
    /** URL del servicio de push del navegador (FCM, Apple, Mozilla). Única. */
    readonly endpoint: string,
    /** Claves con las que se cifra cada aviso para ese dispositivo. */
    readonly p256dh: string,
    readonly auth: string,
  ) {}
}
