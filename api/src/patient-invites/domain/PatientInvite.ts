export const InviteChannel = {
  EMAIL: 'email',
  WHATSAPP: 'whatsapp',
} as const;
export type InviteChannel = (typeof InviteChannel)[keyof typeof InviteChannel];

import type { InviteEmailKind } from './EmailSender.js';

/**
 * Vigencia de cada link de ingreso y de recuperación: 1 hora. Vale para
 * las invitaciones de paciente y de doctor (correo o WhatsApp), los correos de
 * confirmación y de recuperación, y el link de WhatsApp para una contraseña
 * nueva. Siguen sirviendo una sola vez. Los de confirmación y recuperación los
 * corta el "Email OTP Expiration" de Supabase: tiene que quedar en 3600, el
 * valor de fábrica, para que coincida con lo que dicen los mensajes.
 */
export const LINK_TTL_MINUTES = 60;

export const INVITE_TTL_MINUTES: Record<InviteEmailKind, number> = {
  patient: LINK_TTL_MINUTES,
  doctor: LINK_TTL_MINUTES,
};

/** "1 hora", "24 horas", "1 minuto" — para el copy de los mensajes que avisan cuándo vence el link. */
export function formatInviteTtl(minutes: number): string {
  if (minutes >= 60 && minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? '1 hora' : `${hours} horas`;
  }
  return minutes === 1 ? '1 minuto' : `${minutes} minutos`;
}

export class PatientInvite {
  constructor(
    readonly id: string,
    readonly userId: string,
    readonly patientId: string | null,
    readonly channel: string,
    readonly expiresAt: Date,
    readonly usedAt: Date | null,
    readonly createdAt: Date,
  ) {}

  isRedeemable(now: Date = new Date()): boolean {
    return this.usedAt === null && this.expiresAt.getTime() > now.getTime();
  }
}
