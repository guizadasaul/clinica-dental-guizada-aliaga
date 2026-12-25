/** Canales externos que se pueden vincular a una cuenta (hoy, solo WhatsApp). */
export type LinkableChannel = 'whatsapp';

/**
 * Un número de un canal externo vinculado a una cuenta (CLI-100). La
 * posesión se probó con un código de un solo uso enviado desde ese número.
 * Tiene prioridad sobre users.phone (CLI-146), que lo carga un tercero.
 */
export interface ChannelIdentity {
  id: string;
  userId: string;
  channel: LinkableChannel;
  /** E.164, ej. +59171234567 */
  externalId: string;
  verifiedAt: Date;
  revokedAt: Date | null;
  /** Último mensaje recibido desde ese número; null si no escribió desde que lo vinculó. */
  lastUsedAt: Date | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Días sin uso tras los que un vínculo deja de valer, si no se configura otro. */
export const DEFAULT_LINK_MAX_IDLE_DAYS = 90;

/**
 * Un vínculo que no se usa vence: las telefónicas reasignan los números, y
 * quien recibiera uno vinculado vería los datos de otra persona.
 */
export function isIdleIdentity(
  identity: Pick<ChannelIdentity, 'verifiedAt' | 'lastUsedAt'>,
  now: Date,
  maxIdleDays: number,
): boolean {
  const lastSeen = identity.lastUsedAt ?? identity.verifiedAt;
  return now.getTime() - lastSeen.getTime() > maxIdleDays * DAY_MS;
}

/** Anotar cada mensaje sería una escritura por mensaje: alcanza con una por día. */
export function needsUsageMark(
  identity: Pick<ChannelIdentity, 'lastUsedAt'>,
  now: Date,
): boolean {
  return (
    identity.lastUsedAt === null ||
    now.getTime() - identity.lastUsedAt.getTime() >= DAY_MS
  );
}

export interface NewLinkCodeData {
  userId: string;
  channel: LinkableChannel;
  codeHash: string;
  expiresAt: Date;
}

export interface LinkIdentityResult {
  identity: ChannelIdentity;
  /** Cuenta que tenía ese número vinculado y lo perdió (para avisarle por el canal). */
  previousUserId: string | null;
}

/**
 * Persistencia de la vinculación. Toda consulta de códigos filtra por
 * vigencia (sin usar y sin vencer) en la misma operación.
 */
export interface ChannelIdentityRepository {
  /** Borra los códigos sin usar del usuario en ese canal y guarda el nuevo, en una transacción. */
  replaceLinkCode(data: NewLinkCodeData): Promise<void>;
  /** true si hay un código vigente con ese hash (para no repetir uno activo). */
  hasActiveLinkCode(codeHash: string, now: Date): Promise<boolean>;
  /** Marca como usado el código vigente con ese hash y devuelve su dueño; null si no hay. */
  consumeLinkCode(
    channel: LinkableChannel,
    codeHash: string,
    now: Date,
  ): Promise<string | null>;
  countFailedAttemptsSince(
    channel: LinkableChannel,
    externalId: string,
    since: Date,
  ): Promise<number>;
  recordAttempt(
    channel: LinkableChannel,
    externalId: string,
    succeeded: boolean,
  ): Promise<void>;
  /**
   * Vincula el número al usuario. Si estaba vinculado a otra cuenta, revoca
   * ese vínculo en la misma transacción, y también el número que este usuario
   * tenía antes en el canal; si ya era suyo, lo deja.
   */
  linkIdentity(
    userId: string,
    channel: LinkableChannel,
    externalId: string,
    now: Date,
  ): Promise<LinkIdentityResult>;
  findActiveByExternalId(
    channel: LinkableChannel,
    externalId: string,
  ): Promise<ChannelIdentity | null>;
  findActiveForUser(userId: string): Promise<ChannelIdentity[]>;
  /** true si revocó un vínculo activo de ese usuario; false si no existe o es de otro. */
  revokeForUser(id: string, userId: string, now: Date): Promise<boolean>;
  /** Anota que llegó un mensaje desde ese número. */
  markUsed(id: string, now: Date): Promise<void>;
  /** Revoca los vínculos sin uso desde antes de `cutoff`; devuelve cuántos. */
  revokeIdleSince(cutoff: Date, now: Date): Promise<number>;
  /**
   * Activa o desactiva el asistente de una persona por ese canal. Al
   * desactivar, en la misma transacción, revoca su número vinculado y borra
   * sus códigos sin usar: si se lo vuelven a activar, vincula de nuevo.
   */
  setChannelAccess(
    userId: string,
    channel: LinkableChannel,
    enabled: boolean,
    now: Date,
  ): Promise<void>;
  /** Borra códigos vencidos o usados e intentos anteriores a `date` (retención). */
  purgeLinkDataBefore(date: Date): Promise<number>;
}

export const ChannelIdentityRepository = Symbol('ChannelIdentityRepository');
