import {
  ForbiddenException,
  Injectable,
  Inject,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../domain/AuthenticatedUser';
import { User } from '../domain/User';
import { ACCOUNT_DISABLED_MESSAGE } from '../domain/account-disabled';
import { UserRepository } from '../domain/UserRepository';
import { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';
import { EmailSender } from '../../patient-invites/domain/EmailSender';
import type { EmailSender as IEmailSender } from '../../patient-invites/domain/EmailSender';
import { InvitedAccountService } from './invited-account.service';
import { confirmationUrl, recoveryUrl } from './account-links';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(UserRepository) private readonly userRepository: UserRepository,
    private readonly invitedAccounts: InvitedAccountService,
    private readonly supabaseAdminService: SupabaseAdminService,
    @Inject(EmailSender) private readonly emailSender: IEmailSender,
  ) {}

  /**
   * Con `inviteToken`, quien volvió de Google con el link de registro: se une
   * a su ficha, o 409 si esa cuenta ya es de otra persona. Un link vencido o
   * ya usado no impide entrar.
   */
  async syncUser(
    authUser: AuthenticatedUser,
    inviteToken?: string,
  ): Promise<User> {
    if (inviteToken) {
      const linked = await this.invitedAccounts.linkLogin(
        authUser,
        inviteToken,
      );
      if (linked) {
        return linked;
      }
    }

    // Un login de Google, por sí solo, ya no crea una cuenta: solo actualiza
    // el perfil de una que ya existe (reservó y pagó, el doctor la creó, o
    // ya canjeó una invitación antes). Sin fila previa y sin invitación
    // válida, no queda ningún rastro en users — la única cuenta real que
    // existe es la de Supabase, que no está bajo nuestro control.
    const existing = await this.userRepository.findByAuthUserId(authUser.uid);
    if (!existing) {
      throw new NotFoundException(
        'No hay una cuenta asociada a este login todavía',
      );
    }
    if (!existing.isActive) {
      throw new ForbiddenException(ACCOUNT_DISABLED_MESSAGE);
    }
    return this.userRepository.upsertByAuthUserId({
      authUserId: authUser.uid,
      email: authUser.email,
      ...(authUser.phone && { phone: authUser.phone }),
      displayName: authUser.displayName,
      photoUrl: authUser.photoUrl,
    });
  }

  /**
   * Reenvía el correo de confirmación (CLI-242). Siempre termina igual (no
   * revela si el correo existe): solo manda algo si es una cuenta vinculada
   * que todavía no confirmó, y nunca crea una cuenta.
   */
  async resendEmailConfirmation(email: string): Promise<void> {
    const account = await this.userRepository.findByEmail(email);
    if (!account?.authUserId) return;
    const pending = await this.supabaseAdminService.createEmailConfirmation(
      account.authUserId,
    );
    if (!pending) return;
    await this.emailSender.sendAccountEmail({
      to: pending.email,
      displayName: account.displayName,
      actionUrl: confirmationUrl(pending.hashedToken),
      kind: 'confirm_email',
    });
  }

  /**
   * "Olvidé mi contraseña" (CLI-243). Antes lo pedía el navegador a
   * Supabase, que no estaba mandando el correo, y la pantalla igual decía
   * "Revisa tu correo". Ahora el link lo arma el backend y sale por Resend;
   * funciona en cualquier navegador. Nunca lanza: la respuesta es la misma
   * exista o no la cuenta, y las fallas quedan en el log.
   */
  async requestPasswordRecovery(email: string): Promise<void> {
    try {
      const hashedToken =
        await this.supabaseAdminService.createRecoveryLink(email);
      if (!hashedToken) return;
      const account = await this.userRepository.findByEmail(email);
      await this.emailSender.sendAccountEmail({
        to: email,
        displayName: account?.displayName ?? null,
        actionUrl: recoveryUrl(hashedToken),
        kind: 'reset_password',
      });
    } catch (error) {
      this.logger.error('No se pudo mandar el correo de recuperación', error);
    }
  }

  /** Ya se le abrió la guía de primeros pasos: no se le vuelve a abrir sola. */
  async markGuideSeen(authUserId: string): Promise<void> {
    const user = await this.getCurrentUser(authUserId);
    await this.userRepository.markGuideSeen(user.id);
  }

  async getCurrentUser(uid: string): Promise<User> {
    const user = await this.userRepository.findByAuthUserId(uid);
    if (!user) {
      throw new NotFoundException(
        'User not found. Call POST /auth/sync first.',
      );
    }
    if (!user.isActive) {
      throw new ForbiddenException(ACCOUNT_DISABLED_MESSAGE);
    }
    return user;
  }
}
