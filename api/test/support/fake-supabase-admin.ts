import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import type { PhoneLoginResult } from '../../src/auth/domain/value-objects/PhoneLoginError';

/**
 * Reemplaza a SupabaseAdminService en los e2e (CLI-241): guarda las cuentas
 * creadas en memoria en vez de llamar al Admin API de Supabase, con los
 * mismos errores que el real (409 si el teléfono ya existe).
 */
export class FakeSupabaseAdmin {
  /** authUserId → teléfono E.164, de las cuentas creadas por teléfono. */
  readonly phoneUsers = new Map<string, string>();
  /** authUserId → teléfono confirmado como login (setConfirmedPhone). */
  readonly confirmedPhones = new Map<string, string>();
  /** authUserId → cuenta creada por correo (CLI-242). */
  readonly emailUsers = new Map<
    string,
    { email: string; confirmed: boolean; google?: boolean }
  >();
  /** Las cuentas de teléfono que ya entraron alguna vez. */
  readonly signedIn = new Set<string>();
  readonly deletedUsers: string[] = [];
  /** authUserId → contraseña con la que se creó, o la última de setPassword (CLI-244). */
  readonly passwords = new Map<string, string>();
  /** Si está, setPassword falla con este error (una sola vez). */
  failNextSetPassword: Error | null = null;
  private tokenSequence = 0;

  createPhoneUser(
    phoneE164: string,
    password: string,
  ): Promise<{ authUserId: string }> {
    if ([...this.phoneUsers.values()].includes(phoneE164)) {
      return Promise.reject(
        new ConflictException('Ese teléfono ya está registrado'),
      );
    }
    const authUserId = randomUUID();
    this.phoneUsers.set(authUserId, phoneE164);
    this.passwords.set(authUserId, password);
    return Promise.resolve({ authUserId });
  }

  /** Las cuentas que el fake no creó son las de los fixtures: ya entraron. */
  hasSignedIn(authUserId: string): Promise<boolean | null> {
    const email = this.emailUsers.get(authUserId);
    const known = email !== undefined || this.phoneUsers.has(authUserId);
    return Promise.resolve(
      !known || (email?.confirmed ?? false) || this.signedIn.has(authUserId),
    );
  }

  async findLogin(credential: { email: string } | { phone: string }): Promise<{
    authUserId: string;
    hasSignedIn: boolean;
    usesGoogle: boolean;
  } | null> {
    const authUserId =
      'email' in credential
        ? this.idOfEmail(credential.email)
        : [...this.phoneUsers.entries()].find(
            ([, phone]) => phone === credential.phone,
          )?.[0];
    if (!authUserId) return null;
    return {
      authUserId,
      hasSignedIn: (await this.hasSignedIn(authUserId)) === true,
      usesGoogle: this.emailUsers.get(authUserId)?.google ?? false,
    };
  }

  /** Alguien que tocó «Continuar con Google» sin haber sido invitado. */
  addGoogleUser(email: string): string {
    const authUserId = randomUUID();
    this.emailUsers.set(authUserId, { email, confirmed: true, google: true });
    return authUserId;
  }

  private idOfEmail(email: string): string | undefined {
    return [...this.emailUsers.entries()].find(
      ([, user]) => user.email === email,
    )?.[0];
  }

  setConfirmedPhone(
    authUserId: string,
    phoneE164: string,
  ): Promise<PhoneLoginResult> {
    this.confirmedPhones.set(authUserId, phoneE164);
    return Promise.resolve({ ok: true });
  }

  /** Suelta el número si esa cuenta lo tenía, como el real. */
  releasePhone(authUserId: string, phoneE164: string): Promise<boolean> {
    const held = [this.phoneUsers, this.confirmedPhones].filter(
      (phones) => phones.get(authUserId) === phoneE164,
    );
    held.forEach((phones) => phones.delete(authUserId));
    return Promise.resolve(held.length > 0);
  }

  /** Solo no tiene correo quien se registró por teléfono. */
  hasEmailLogin(authUserId: string): Promise<boolean | null> {
    return Promise.resolve(!this.phoneUsers.has(authUserId));
  }

  /** 409 si el correo ya tiene una cuenta, confirmada o no. */
  createEmailUser(
    email: string,
    password: string,
  ): Promise<{ authUserId: string; hashedToken: string }> {
    if (this.idOfEmail(email)) {
      return Promise.reject(
        new ConflictException(
          'Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.',
        ),
      );
    }
    const authUserId = randomUUID();
    this.emailUsers.set(authUserId, { email, confirmed: false });
    this.passwords.set(authUserId, password);
    return Promise.resolve({ authUserId, hashedToken: this.nextToken() });
  }

  createEmailConfirmation(
    authUserId: string,
  ): Promise<{ email: string; hashedToken: string } | null> {
    const user = this.emailUsers.get(authUserId);
    return Promise.resolve(
      user && !user.confirmed
        ? { email: user.email, hashedToken: this.nextToken() }
        : null,
    );
  }

  /** Como generateLink recovery: null si no hay una cuenta con ese correo (CLI-243). */
  createRecoveryLink(email: string): Promise<string | null> {
    const exists = [...this.emailUsers.values()].some((u) => u.email === email);
    return Promise.resolve(exists ? this.nextToken() : null);
  }

  setPassword(authUserId: string, password: string): Promise<void> {
    const failure = this.failNextSetPassword;
    if (failure) {
      this.failNextSetPassword = null;
      return Promise.reject(failure);
    }
    this.passwords.set(authUserId, password);
    return Promise.resolve();
  }

  deleteUser(authUserId: string): Promise<void> {
    this.deletedUsers.push(authUserId);
    this.emailUsers.delete(authUserId);
    this.phoneUsers.delete(authUserId);
    this.passwords.delete(authUserId);
    return Promise.resolve();
  }

  /** Lo que haría verifyOtp al abrir el link del correo. */
  confirmEmail(authUserId: string): void {
    const user = this.emailUsers.get(authUserId);
    if (user) user.confirmed = true;
  }

  private nextToken(): string {
    this.tokenSequence += 1;
    return `hash-${this.tokenSequence}`;
  }

  reset(): void {
    this.phoneUsers.clear();
    this.confirmedPhones.clear();
    this.emailUsers.clear();
    this.signedIn.clear();
    this.deletedUsers.length = 0;
    this.passwords.clear();
    this.failNextSetPassword = null;
  }
}
