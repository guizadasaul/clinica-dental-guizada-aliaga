import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../domain/AuthenticatedUser';
import type { User } from '../domain/User';
import { UserRepository } from '../domain/UserRepository';
import type {
  LinkAuthIdentityData,
  UserRepository as IUserRepository,
} from '../domain/UserRepository';
import { UserRole } from '../domain/value-objects/UserRole';
import { PatientInvitesService } from '../../patient-invites/application/patient-invites.service';
import type { InviteTarget } from '../../patient-invites/application/patient-invites.service';
import { EmailSender } from '../../patient-invites/domain/EmailSender';
import type { EmailSender as IEmailSender } from '../../patient-invites/domain/EmailSender';
import { NotificationEvents } from '../../notifications/application/notification-events.service';
import { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';
import type { EmailSignup } from '../infrastructure/SupabaseAdminService';
import { phoneLastDigits, toLoginE164 } from '../../shared/phone.util';
import { AccountPhoneService } from './account-phone.service';
import { confirmationUrl } from './account-links';

/**
 * El alta con el link de registro, por teléfono, por correo o con Google. Las
 * tres siguen el mismo orden: comprobar todo lo que puede fallar, crear la
 * cuenta, unirla a la ficha y recién ahí dar por usado el link. Si algo falla
 * en el camino, el link sigue sirviendo y no queda ninguna cuenta suelta.
 *
 * Una cuenta que nunca llegó a entrar (el correo estaba mal escrito, no
 * confirmó, se cortó a la mitad) no cuenta como registrada: el alta nueva la
 * reemplaza.
 */
@Injectable()
export class InvitedAccountService {
  private readonly logger = new Logger(InvitedAccountService.name);

  constructor(
    @Inject(UserRepository) private readonly users: IUserRepository,
    private readonly invites: PatientInvitesService,
    private readonly supabase: SupabaseAdminService,
    private readonly accountPhone: AccountPhoneService,
    @Inject(EmailSender) private readonly emailSender: IEmailSender,
    private readonly notificationEvents: NotificationEvents,
  ) {}

  /**
   * Alta por teléfono (CLI-27), sin SMS: el número ya lo verificó la clínica.
   * El de la ficha es el oficial (CLI-144): si tiene uno, solo se puede
   * registrar con ese; si no, no puede ser el de otra persona.
   */
  async registerWithPhone(
    phone: string,
    password: string,
    inviteToken: string,
  ): Promise<void> {
    const invite = await this.openInvite(inviteToken);
    const phoneE164 = toLoginE164(phone);
    if (invite.phone && toLoginE164(invite.phone) !== phoneE164) {
      throw new UnprocessableEntityException(
        `Regístrate con el número que diste en la clínica (terminado en ${phoneLastDigits(invite.phone)}).`,
      );
    }
    if (!invite.phone) {
      await this.accountPhone.assertFree(phoneE164, 'self');
    }
    await this.dropUnusedAccount(invite);
    const authUserId = await this.accountPhone.createAccount(
      phoneE164,
      password,
    );
    await this.linkNewAccount(invite, {
      authUserId,
      email: null,
      phone: phoneE164,
      displayName: null,
      photoUrl: null,
    });
    await this.invites.close(invite.userId);
  }

  /**
   * Alta por correo + contraseña (CLI-242). El correo de confirmación lo manda
   * el backend con un link que funciona en cualquier navegador.
   *
   * El link de registro no se da por usado todavía: hasta que confirme, con el
   * mismo link puede corregir un correo mal escrito. Al entrar por primera vez
   * deja de servir solo (PatientInvitesService.checkStatus).
   */
  async registerWithEmail(
    email: string,
    password: string,
    inviteToken: string,
  ): Promise<void> {
    const invite = await this.openInvite(inviteToken);
    await this.assertEmailFree(email, invite.userId);
    await this.dropUnusedAccount(invite);
    const { authUserId, hashedToken } = await this.createEmailAccount(
      email,
      password,
    );
    const account = await this.linkNewAccount(invite, {
      authUserId,
      email,
      displayName: null,
      photoUrl: null,
    });
    await this.emailSender.sendAccountEmail({
      to: email,
      displayName: account.displayName,
      actionUrl: confirmationUrl(hashedToken),
      kind: 'confirm_email',
    });
  }

  /**
   * Une a la ficha una sesión que ya existe en Supabase: quien volvió de
   * Google con el link de registro. null si el link ya no sirve o si la ficha
   * ya es suya: el ingreso sigue como cualquier otro. 409 si con esa cuenta ya
   * entra otra persona (una mamá que abre el link de su hijo): el link queda
   * intacto para usarlo con otra cuenta.
   */
  async linkLogin(
    login: AuthenticatedUser,
    inviteToken: string,
  ): Promise<User | null> {
    const invite = await this.invites.registrationTarget(inviteToken);
    if (!invite) {
      this.logger.warn(
        `Link de registro vencido o ya usado (uid=${login.uid})`,
      );
      return null;
    }
    const current = await this.users.findByAuthUserId(login.uid);
    if (current?.id === invite.userId) {
      return null;
    }
    if (current?.isActive) {
      throw new ConflictException(
        'Esa cuenta ya es de otra persona de la clínica. Regístrate con otra cuenta de Google, o con tu correo o tu teléfono.',
      );
    }
    if (login.email) {
      await this.assertEmailFree(login.email, invite.userId);
    }
    await this.dropUnusedAccount(invite);
    // La cuenta de alguien dado de baja que vuelve con una ficha nueva.
    if (current) {
      await this.users.unlinkAuthIdentity(current.id, login.uid);
    }
    const linked = await this.link(invite, {
      authUserId: login.uid,
      email: login.email,
      ...(login.phone && { phone: login.phone }),
      displayName: login.displayName,
      photoUrl: login.photoUrl,
    });
    await this.finishLink(linked, login.uid);
    await this.invites.close(invite.userId);
    return linked;
  }

  private async openInvite(inviteToken: string): Promise<InviteTarget> {
    const invite = await this.invites.registrationTarget(inviteToken);
    if (!invite) {
      throw new ForbiddenException('La invitación no es válida o ya venció');
    }
    return invite;
  }

  /** Antes de crear nada: el correo no puede ser el de la ficha de otra persona. */
  private async assertEmailFree(email: string, userId: string): Promise<void> {
    const owner = await this.users.findByEmail(email);
    if (owner && owner.id !== userId) {
      throw new ConflictException(
        'Ese correo ya está en la ficha de otra persona. Usa otro, o escríbele a la clínica para corregirlo.',
      );
    }
  }

  private async dropUnusedAccount(invite: InviteTarget): Promise<void> {
    const { userId, authUserId } = invite;
    if (!authUserId) return;
    const entered = await this.supabase.hasSignedIn(authUserId);
    if (entered === null) {
      throw new ServiceUnavailableException('No se pudo crear la cuenta');
    }
    if (entered) {
      throw new ConflictException(
        'Ya creaste tu cuenta. Inicia sesión; si no recuerdas tu contraseña, ahí mismo puedes recuperarla.',
      );
    }
    await this.users.unlinkAuthIdentity(userId, authUserId);
    await this.supabase.deleteUser(authUserId);
  }

  /**
   * Siempre una cuenta nueva, nunca una que ya existía: sin esto, alguien
   * podía crear antes una cuenta sin confirmar con el correo del paciente y su
   * propia contraseña, y al confirmar el paciente quedaba valiendo la del otro.
   */
  private async createEmailAccount(
    email: string,
    password: string,
  ): Promise<EmailSignup> {
    try {
      return await this.supabase.createEmailUser(email, password);
    } catch (error: unknown) {
      if (!(error instanceof ConflictException)) {
        throw error;
      }
      await this.freeEmail(email, error);
      return this.supabase.createEmailUser(email, password);
    }
  }

  /** Suelta un correo que retiene una cuenta que nadie usa; si alguien la usa, lanza `taken`. */
  private async freeEmail(
    email: string,
    taken: ConflictException,
  ): Promise<void> {
    const login = await this.supabase.findLogin({ email });
    if (!login) throw taken;
    const owner = await this.users.findByAuthUserId(login.authUserId);
    if (owner?.isActive) throw taken;
    if (!owner && login.hasSignedIn) {
      throw login.usesGoogle
        ? new ConflictException(
            'Con ese correo ya entraste antes usando Google. Toca «Continuar con Google» para terminar tu registro.',
          )
        : taken;
    }
    if (owner) {
      await this.users.unlinkAuthIdentity(owner.id, login.authUserId);
    }
    await this.supabase.deleteUser(login.authUserId);
  }

  /** Une la cuenta recién creada; si no se puede, la deshace. */
  private async linkNewAccount(
    invite: InviteTarget,
    identity: LinkAuthIdentityData,
  ): Promise<User> {
    let linked: User;
    try {
      linked = await this.link(invite, identity);
    } catch (error: unknown) {
      await this.supabase.deleteUser(identity.authUserId);
      throw error;
    }
    await this.finishLink(linked, identity.authUserId);
    return linked;
  }

  private async link(
    invite: InviteTarget,
    identity: LinkAuthIdentityData,
  ): Promise<User> {
    const linked = await this.accountPhone.saving('self', () =>
      this.users.linkAuthIdentity(invite.userId, identity),
    );
    if (!linked) {
      throw new ConflictException('Este link de registro ya se usó');
    }
    return linked;
  }

  private async finishLink(linked: User, authUserId: string): Promise<void> {
    await this.enableFichaPhoneLogin(linked, authUserId);
    // Aviso push al admin cuando un doctor invitado termina su alta (CLI-77).
    if (linked.role === UserRole.ODONTOLOGIST) {
      void this.notificationEvents.doctorActivated(linked.id);
    }
  }

  /**
   * El teléfono de la ficha queda como login desde el primer momento, sin que
   * el doctor vuelva a tocarla. Si no se pudo (CLI-143), el alta sigue igual,
   * pero queda marcado para que el doctor o el admin lo vean en la ficha.
   */
  private async enableFichaPhoneLogin(
    linked: User,
    authUserId: string,
  ): Promise<void> {
    if (!linked.phone) return;
    const result = await this.accountPhone.enableLogin(
      authUserId,
      linked.phone,
    );
    await this.users.updateContactInfo(linked.id, {
      phoneLoginError: result.ok ? null : result.reason,
    });
  }
}
