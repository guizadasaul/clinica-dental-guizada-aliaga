import type { PatientInvite } from './PatientInvite';
import type { InviteEmailKind } from './EmailSender';

export interface CreateInviteData {
  userId: string;
  patientId?: string | null;
  channel: string;
  tokenHash: string;
  expiresAt: Date;
}

export interface InviteTokenStatus {
  /** Sin usar y sin vencer. */
  valid: boolean;
  kind: InviteEmailKind;
  userId: string;
  /** La cuenta que ya está unida a su ficha, si hay: puede que nunca haya entrado. */
  authUserId: string | null;
  /** Teléfono de la ficha del invitado (users.phone), el oficial. Nunca sale completo por el endpoint público. */
  phone: string | null;
}

export interface PatientContactInfo {
  userId: string;
  authUserId: string | null;
  fullName: string;
  phone: string | null;
  email: string | null;
}

export interface IPatientInviteRepository {
  create(data: CreateInviteData): Promise<PatientInvite>;

  /**
   * Marca como usados todos los invites pendientes (`used_at IS NULL`) de un
   * user, sin importar el canal: al terminar su registro, y antes de crear un
   * invite nuevo, para que un link viejo (mandado por error, a la casilla
   * equivocada, o simplemente reemplazado) deje de servir de inmediato.
   */
  invalidatePendingForUser(userId: string, now: Date): Promise<void>;

  /** Lee patients+users directo (no depende de PatientsModule). null si el patient no existe. */
  findPatientContactInfo(patientId: string): Promise<PatientContactInfo | null>;

  /**
   * Chequeo de solo lectura — nunca consume el token. Para /invitacion/:token
   * antes de mandar a Google. null si el token no existe; si existe devuelve
   * si sigue siendo canjeable y a quién iba dirigido (`kind`, derivado del rol
   * del user invitado), aunque ya esté vencido o usado — así la landing puede
   * decir a quién pedirle el reenvío.
   */
  findTokenStatus(
    tokenHash: string,
    now: Date,
  ): Promise<InviteTokenStatus | null>;
}

export const PatientInviteRepository = Symbol('IPatientInviteRepository');
