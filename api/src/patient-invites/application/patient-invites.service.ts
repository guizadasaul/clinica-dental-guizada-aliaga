import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes, createHash } from 'node:crypto';
import {
  INVITE_TTL_MINUTES,
  InviteChannel,
  formatInviteTtl,
} from '../domain/PatientInvite.js';
import { PatientInviteRepository } from '../domain/PatientInviteRepository.js';
import type { IPatientInviteRepository } from '../domain/PatientInviteRepository.js';
import { EmailSender } from '../domain/EmailSender.js';
import type {
  EmailSender as IEmailSender,
  InviteEmailKind,
} from '../domain/EmailSender.js';
import { SupabaseAdminService } from '../../auth/infrastructure/SupabaseAdminService.js';
import { buildWhatsappUrl, phoneLastDigits } from '../../shared/phone.util.js';

export interface CreateInviteResult {
  whatsappUrl?: string;
}

/** Respuesta pública de /invites/:token/status. Sin `kind` cuando el token no existe. */
export interface InviteStatus {
  valid: boolean;
  kind?: InviteEmailKind;
  /**
   * Últimos 3 dígitos del teléfono de la ficha, solo si la invitación sigue
   * vigente y la ficha tiene teléfono: la landing le dice al invitado con qué
   * número registrarse, sin exponerlo completo a quien tenga el link.
   */
  phoneHint?: string;
}

/** De quién es un link de registro vigente (uso interno, nunca sale por HTTP). */
export interface InviteTarget {
  userId: string;
  /** La cuenta que ya está unida a su ficha, si hay: puede que nunca haya entrado. */
  authUserId: string | null;
  /** Teléfono de la ficha: si está, es el único con el que se puede registrar. */
  phone: string | null;
}

/** A quién se le manda el link. */
export interface InviteContact {
  authUserId: string | null;
  fullName: string;
  phone: string | null;
  email: string | null;
}

function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

// WhatsApp no soporta HTML — *negrita* y _cursiva_ son su propio markdown.
// Sin emojis a propósito: wa.me/api.whatsapp.com corrompe a "�" cualquier
// carácter de 3+ bytes en UTF-8 (emojis, ⏳, etc.) al procesar el parámetro
// `text` — verificado navegando directo a api.whatsapp.com/send con una URL
// armada a mano, sin pasar por nuestro código. Los acentos españoles (2
// bytes) sí sobreviven, por eso el resto del mensaje no se ve afectado.
// El título va primero: es lo que se lee en la lista de chats, sin abrirlo.
interface WhatsappCopy {
  title: string;
  intro: string;
  callToAction: string;
}

const WHATSAPP_COPY: Record<InviteEmailKind, WhatsappCopy> = {
  patient: {
    title: 'Completa tu registro',
    intro:
      'Ya tienes tu ficha en la clínica. Solo falta crear tu cuenta para ver tus citas, tu historial y tus pagos.',
    callToAction: 'Toca aquí para registrarte:',
  },
  doctor: {
    title: 'Crea tu acceso al equipo',
    intro:
      'Ya eres parte del equipo. Solo falta crear tu cuenta para entrar a tu panel, tu agenda y las fichas de tus pacientes.',
    callToAction: 'Toca aquí para crear tu acceso:',
  },
};

/** Dónde se abre cada link: WhatsApp muestra otra vista previa en cada dirección. */
const INVITE_PATH: Record<InviteEmailKind, string> = {
  patient: 'registro',
  doctor: 'equipo',
};

function buildWhatsappMessage(
  fullName: string,
  inviteUrl: string,
  kind: InviteEmailKind,
): string {
  const copy = WHATSAPP_COPY[kind];
  return [
    `*${copy.title}*`,
    'Clínica Dental Guizada-Aliaga',
    '',
    `Hola, *${fullName}*. ${copy.intro}`,
    '',
    `*${copy.callToAction}*`,
    inviteUrl,
    '',
    'Puedes usar Google, tu correo o tu teléfono.',
    `_Este enlace es solo para ti y vence en ${formatInviteTtl(INVITE_TTL_MINUTES[kind])}._`,
  ].join('\n');
}

@Injectable()
export class PatientInvitesService {
  constructor(
    @Inject(PatientInviteRepository)
    private readonly inviteRepo: IPatientInviteRepository,
    @Inject(EmailSender) private readonly emailSender: IEmailSender,
    private readonly supabase: SupabaseAdminService,
  ) {}

  async createInvite(
    patientId: string,
    channel: string,
  ): Promise<CreateInviteResult> {
    const contact = await this.inviteRepo.findPatientContactInfo(patientId);
    if (!contact) {
      throw new NotFoundException('Paciente no encontrado');
    }
    return this.buildAndSendInvite({
      userId: contact.userId,
      patientId,
      channel,
      contact,
      kind: 'patient',
    });
  }

  /**
   * Mismo mecanismo que createInvite, generalizado a cualquier user (no solo
   * pacientes) — CLI-63 lo usa para invitar doctores nuevos por email.
   */
  createInviteForUser(
    userId: string,
    channel: string,
    contact: InviteContact,
    kind: InviteEmailKind,
  ): Promise<CreateInviteResult> {
    return this.buildAndSendInvite({
      userId,
      patientId: null,
      channel,
      contact,
      kind,
    });
  }

  private async buildAndSendInvite(params: {
    userId: string;
    patientId: string | null;
    channel: string;
    contact: InviteContact;
    kind: InviteEmailKind;
  }): Promise<CreateInviteResult> {
    const { userId, patientId, channel, contact, kind } = params;
    const subject = kind === 'doctor' ? 'El doctor' : 'El paciente';
    if (channel === InviteChannel.EMAIL && !contact.email) {
      throw new ConflictException(
        `${subject} no tiene un email cargado todavía`,
      );
    }
    if (channel === InviteChannel.WHATSAPP && !contact.phone) {
      throw new ConflictException(
        `${subject} no tiene un teléfono cargado todavía`,
      );
    }
    // Quien nunca llegó a entrar (el correo mal escrito, sin confirmar) puede
    // registrarse de nuevo: esa cuenta se reemplaza.
    if (await this.hasEntered(contact.authUserId)) {
      throw new ConflictException(
        kind === 'doctor'
          ? 'El doctor ya tiene su cuenta y entró con ella. Si olvidó su contraseña, puede recuperarla en «Iniciar sesión».'
          : 'El paciente ya tiene su cuenta y entró con ella. Mándale el link para una contraseña nueva.',
      );
    }

    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = new Date();
    const ttlMinutes = INVITE_TTL_MINUTES[kind];
    const expiresAt = new Date(now.getTime() + ttlMinutes * 60 * 1000);
    // Cualquier invite pendiente anterior de este user (mismo canal u
    // otro) muere apenas se manda uno nuevo — nunca conviven dos links
    // válidos en paralelo.
    await this.inviteRepo.invalidatePendingForUser(userId, now);
    await this.inviteRepo.create({
      userId,
      patientId,
      channel,
      tokenHash,
      expiresAt,
    });

    const frontendUrl = (
      process.env['FRONTEND_URL'] ?? 'http://localhost:4200'
    ).replace(/\/$/, '');
    const inviteUrl = `${frontendUrl}/${INVITE_PATH[kind]}/${rawToken}`;

    if (channel === InviteChannel.EMAIL) {
      await this.emailSender.sendInviteEmail({
        to: contact.email!,
        displayName: contact.fullName,
        inviteUrl,
        kind,
      });
      return {};
    }

    const message = buildWhatsappMessage(contact.fullName, inviteUrl, kind);
    return { whatsappUrl: buildWhatsappUrl(contact.phone!, message) };
  }

  /** Terminó su registro: ningún link de registro suyo sirve más. */
  close(userId: string): Promise<void> {
    return this.inviteRepo.invalidatePendingForUser(userId, new Date());
  }

  private async hasEntered(authUserId: string | null): Promise<boolean> {
    return (
      authUserId !== null &&
      (await this.supabase.hasSignedIn(authUserId)) === true
    );
  }

  async checkStatus(rawToken: string): Promise<InviteStatus> {
    const status = await this.inviteRepo.findTokenStatus(
      hashToken(rawToken),
      new Date(),
    );
    // Un token que no existe no revela nada: ni siquiera a quién iría dirigido.
    if (!status) {
      return { valid: false };
    }
    // Quien se registró con su correo ya usó el link apenas entra a su cuenta.
    const valid = status.valid && !(await this.hasEntered(status.authUserId));
    return {
      valid,
      kind: status.kind,
      ...(valid &&
        status.phone && { phoneHint: phoneLastDigits(status.phone) }),
    };
  }

  /** null si el link no existe, venció o ya se usó. */
  async registrationTarget(rawToken: string): Promise<InviteTarget | null> {
    const status = await this.inviteRepo.findTokenStatus(
      hashToken(rawToken),
      new Date(),
    );
    if (!status?.valid) {
      return null;
    }
    const { userId, authUserId, phone } = status;
    return { userId, authUserId, phone };
  }
}
