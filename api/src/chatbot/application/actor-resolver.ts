import { ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { User } from '../../auth/domain/User';
import { UserRole } from '../../auth/domain/value-objects/UserRole';
import { UserRepository } from '../../auth/domain/UserRepository';
import type { UserRepository as IUserRepository } from '../../auth/domain/UserRepository';
import { PatientRepository } from '../../patients/domain/PatientRepository';
import type { IPatientRepository } from '../../patients/domain/PatientRepository';
import type { ChatActor, UserActor } from '../domain/ChatActor';
import type { LinkableChannel } from '../domain/ChannelIdentity';
import type { ChannelAssurance } from '../domain/ToolContext';
import { ChannelLinkingService } from './channel-linking.service';

/** Cómo se reconoció a quien escribe por un canal externo (CLI-146). */
export type ChannelSenderMatch =
  'linked' | 'staff' | 'patient' | 'ambiguous' | 'unknown' | 'disabled';

export interface ChannelSender {
  actor: ChatActor;
  match: ChannelSenderMatch;
}

/**
 * Qué tan cierta es la identidad según cómo se reconoció el número. El
 * número del perfil nadie lo verificó (lo escribe el doctor o el
 * administrador): alcanza para lo de siempre, no para datos clínicos ni de
 * otros pacientes. El vínculo por código sí lo hizo el dueño de la cuenta
 * con su sesión.
 */
export function assuranceOf(match: ChannelSenderMatch): ChannelAssurance {
  if (match === 'linked') return 'linked';
  if (match === 'staff' || match === 'patient') return 'phone';
  return 'none';
}

const STAFF_ROLES: ReadonlySet<UserRole> = new Set([
  UserRole.ODONTOLOGIST,
  UserRole.ADMIN,
]);

/**
 * Traduce la identidad autenticada a un ChatActor (CLI-89). El rol sale
 * siempre de la fila `users` (la misma que dejó RolesGuard en
 * request.appUser), nunca del JWT ni del texto del mensaje.
 */
@Injectable()
export class ActorResolver {
  constructor(
    @Inject(PatientRepository) private readonly patientRepo: IPatientRepository,
    private readonly linking: ChannelLinkingService,
    @Inject(UserRepository) private readonly userRepo: IUserRepository,
  ) {}

  async fromAppUser(user: User): Promise<ChatActor> {
    // RolesGuard no mira is_active (pendiente documentado en api/CLAUDE.md);
    // el chat sí: un doctor dado de baja no sigue consultando por acá.
    // 403 y no 401, mismo criterio que RolesGuard.
    if (!user.isActive) {
      throw new ForbiddenException('Tu cuenta está desactivada');
    }
    const patientId =
      user.role === UserRole.PATIENT
        ? ((await this.patientRepo.findByUserId(user.id))?.id ?? null)
        : null;
    const actor: UserActor = {
      kind: 'user',
      userId: user.id,
      role: user.role,
      patientId,
    };
    // El permiso de administrador solo vale en un doctor: la base no lo deja
    // en otra fila, y acá se vuelve a mirar el rol.
    return user.role === UserRole.ODONTOLOGIST && user.chatAdminAccess
      ? { ...actor, adminAccess: true }
      : actor;
  }

  /**
   * Quién escribe por un canal externo (CLI-100 + CLI-146), sin que se
   * autentique. En orden:
   * 1. vínculo por código activo (VINCULAR ######): tiene prioridad. Uno
   *    sin uso en mucho tiempo ya no vale;
   * 2. el número de UN solo doctor o admin activo;
   * 3. el número de UN solo paciente activo;
   * 4. si varias cuentas comparten el número (una familia), no se adivina:
   *    anónimo con match "ambiguous" para que el canal sugiera el código;
   * 5. si no coincide con nadie, anónimo (solo tools públicas).
   * Una cuenta dada de baja nunca se reconoce. Y si el administrador le
   * desactivó el asistente por este canal, se la reconoce solo para decirle
   * eso (match "disabled"): no se le atiende ni como visitante.
   */
  async fromChannelSender(
    channel: LinkableChannel,
    externalId: string,
  ): Promise<ChannelSender> {
    const identity = await this.linking.usableIdentity(channel, externalId);
    if (identity) {
      const linked = await this.userRepo.findById(identity.userId);
      if (linked?.isActive) {
        return this.recognized(linked, 'linked');
      }
    }

    const owners = await this.userRepo.findActiveByPhone(externalId);
    const staff = owners.filter((u) => STAFF_ROLES.has(u.role));
    const patients = owners.filter((u) => u.role === UserRole.PATIENT);
    if (staff.length === 1) {
      return this.recognized(staff[0], 'staff');
    }
    if (staff.length === 0 && patients.length === 1) {
      return this.recognized(patients[0], 'patient');
    }
    return {
      actor: this.anonymous(),
      match: owners.length > 1 ? 'ambiguous' : 'unknown',
    };
  }

  private async recognized(
    user: User,
    match: 'linked' | 'staff' | 'patient',
  ): Promise<ChannelSender> {
    if (!user.chatWhatsappEnabled) {
      return { actor: this.anonymous(), match: 'disabled' };
    }
    return { actor: await this.fromAppUser(user), match };
  }

  anonymous(): ChatActor {
    return { kind: 'anonymous' };
  }
}
