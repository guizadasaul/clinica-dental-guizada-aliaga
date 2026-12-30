import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  ConflictException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  createClient,
  type AuthError,
  type SupabaseClient,
  type User,
} from '@supabase/supabase-js';
import {
  PhoneLoginError,
  type PhoneLoginResult,
} from '../domain/value-objects/PhoneLoginError.js';

/**
 * Supabase no admite teléfonos repetidos. Al crear un usuario lo dice con un
 * 422 `phone_exists`, pero al actualizar uno existente (updateUserById)
 * responde un 500 genérico "Error updating user", sin código — verificado
 * contra el proyecto real (CLI-143). Las dos formas se tratan como "en uso".
 */
function isPhoneInUse(error: AuthError): boolean {
  return (
    error.code === 'phone_exists' ||
    (error.status === 500 && error.message === 'Error updating user')
  );
}

/** Contraseña filtrada o demasiado simple: lo decide la configuración de Supabase. */
function weakPassword(): BadRequestException {
  return new BadRequestException(
    'Esa contraseña es muy fácil de adivinar. Elige otra.',
  );
}

/** Tamaño de página de la lista de cuentas (el máximo que da Supabase). */
const USERS_PAGE = 1000;

/**
 * Un número que no puede existir (el código de país 999 no está asignado),
 * distinto cada vez: ocupa el lugar del que se suelta en releasePhone().
 */
function unusablePhone(): string {
  const digits = Array.from({ length: 12 }, () => randomInt(10)).join('');
  return `+999${digits}`;
}

/**
 * Cliente admin de Supabase (service_role key) — se usa para confirmar un
 * teléfono como credencial de login sin pasar por el flujo de SMS/OTP de
 * Supabase (el dato ya lo verificó el doctor al cargarlo en la ficha del
 * paciente, así que se confía en él igual que hoy se confía en el email), y
 * para crear cuentas nuevas por teléfono+contraseña (CLI-27) — la única
 * forma de crear un usuario de Supabase con un teléfono ya confirmado sin
 * disparar un SMS real es vía esta Admin API.
 */
@Injectable()
export class SupabaseAdminService {
  private readonly logger = new Logger(SupabaseAdminService.name);
  private readonly client: SupabaseClient | null;

  constructor() {
    const supabaseUrl = process.env['SUPABASE_URL'];
    const serviceRoleKey = process.env['SUPABASE_SERVICE_ROLE_KEY'];
    this.client =
      supabaseUrl && serviceRoleKey
        ? createClient(supabaseUrl, serviceRoleKey, {
            auth: { autoRefreshToken: false, persistSession: false },
          })
        : null;
  }

  /**
   * Nunca lanza: quien llama decide qué hacer con un teléfono que no quedó
   * habilitado (rechazar el cambio o dejarlo marcado en la cuenta).
   */
  async setConfirmedPhone(
    authUserId: string,
    phoneE164: string,
  ): Promise<PhoneLoginResult> {
    if (!this.client) {
      this.logger.warn(
        'SUPABASE_SERVICE_ROLE_KEY no configurada — no se pudo confirmar el teléfono en Supabase Auth',
      );
      return { ok: true };
    }
    const { error } = await this.client.auth.admin.updateUserById(authUserId, {
      phone: phoneE164,
      phone_confirm: true,
    });
    if (!error) {
      return { ok: true };
    }
    const reason = isPhoneInUse(error)
      ? PhoneLoginError.PHONE_IN_USE
      : PhoneLoginError.UNKNOWN;
    this.logger.error(
      `No se pudo confirmar el teléfono en Supabase Auth (uid=${authUserId}, motivo=${reason})`,
      error,
    );
    return { ok: false, reason };
  }

  /**
   * Deja libre un teléfono que una cuenta ya no usa. Supabase no permite
   * quitarlo (acepta "" y null, pero lo conserva: verificado contra el
   * proyecto real), así que se reemplaza por uno imposible. La cuenta sigue
   * existiendo y entrando con su correo. Nunca lanza; false si no lo tenía o
   * si falló.
   */
  async releasePhone(authUserId: string, phoneE164: string): Promise<boolean> {
    if (!this.client) return false;
    const { data } = await this.client.auth.admin.getUserById(authUserId);
    // Supabase lo devuelve sin el "+".
    if (data?.user?.phone !== phoneE164.replace(/\D/g, '')) return false;
    const { error } = await this.client.auth.admin.updateUserById(authUserId, {
      phone: unusablePhone(),
      phone_confirm: true,
    });
    if (error) {
      this.logger.error(
        `No se pudo liberar el teléfono de una cuenta (uid=${authUserId})`,
        error,
      );
    }
    return !error;
  }

  /**
   * ¿Puede entrar con un correo (o Google)? null si no se pudo averiguar. Si
   * no puede, su teléfono es la única llave de su cuenta.
   */
  async hasEmailLogin(authUserId: string): Promise<boolean | null> {
    if (!this.client) return null;
    const { data } = await this.client.auth.admin.getUserById(authUserId);
    return data?.user ? !!data.user.email : null;
  }

  /**
   * ¿Entró alguna vez? false también si la cuenta ya no existe; null si no se
   * pudo averiguar. Confirmar el correo cuenta como entrar: deja la sesión
   * iniciada.
   */
  async hasSignedIn(authUserId: string): Promise<boolean | null> {
    if (!this.client) return null;
    const { data, error } =
      await this.client.auth.admin.getUserById(authUserId);
    if (error) {
      return error.status === 404 ? false : null;
    }
    return !!data.user.last_sign_in_at;
  }

  /**
   * La cuenta que tiene ese correo o ese teléfono. La Admin API no busca por
   * credencial, así que se recorre la lista: se usa solo cuando un alta choca
   * con una cuenta que ya existe. null si no está o no se pudo leer.
   */
  async findLogin(credential: LoginCredential): Promise<SupabaseLogin | null> {
    const client = this.requireClient(
      'El registro no está configurado todavía',
    );
    const matches = ownerOf(credential);
    for (let page = 1; ; page += 1) {
      const { data, error } = await client.auth.admin.listUsers({
        page,
        perPage: USERS_PAGE,
      });
      if (error) {
        this.logger.error('No se pudo leer la lista de cuentas', error);
        return null;
      }
      const user = data.users.find(matches);
      if (user) return toLogin(user);
      if (data.users.length < USERS_PAGE) return null;
    }
  }

  async createPhoneUser(
    phoneE164: string,
    password: string,
  ): Promise<{ authUserId: string }> {
    if (!this.client) {
      throw new ServiceUnavailableException(
        'El registro por teléfono no está configurado todavía',
      );
    }
    const { data, error } = await this.client.auth.admin.createUser({
      phone: phoneE164,
      password,
      phone_confirm: true,
    });
    if (error) {
      if (error.code === 'phone_exists') {
        throw new ConflictException('Ese teléfono ya está registrado');
      }
      if (error.code === 'weak_password') throw weakPassword();
      this.logger.error(
        `No se pudo crear el usuario por teléfono en Supabase Auth (phone=${phoneE164})`,
        error,
      );
      throw new ServiceUnavailableException('No se pudo crear la cuenta');
    }
    return { authUserId: data.user.id };
  }

  /**
   * Cuenta nueva por correo + contraseña, sin confirmar (CLI-242), con el
   * token de su link de confirmación, que manda el backend por Resend. 409 si
   * ese correo ya tiene una cuenta, confirmada o no.
   *
   * Primero createUser y después el link, en ese orden: pedir solo el link con
   * la contraseña devuelve una cuenta que ya existía sin confirmar **sin
   * cambiarle la contraseña** (verificado contra el proyecto real).
   */
  async createEmailUser(email: string, password: string): Promise<EmailSignup> {
    const client = this.requireClient(
      'El registro por correo no está configurado todavía',
    );
    const { data, error } = await client.auth.admin.createUser({
      email,
      password,
      email_confirm: false,
    });
    if (error) {
      if (error.code === 'email_exists') {
        throw new ConflictException(
          'Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.',
        );
      }
      if (error.code === 'weak_password') throw weakPassword();
      this.logger.error(
        'No se pudo crear el usuario por correo en Supabase Auth',
        error,
      );
      throw new ServiceUnavailableException('No se pudo crear la cuenta');
    }
    const authUserId = data.user.id;
    const hashedToken = await this.signupToken(client, email);
    if (!hashedToken) {
      await this.deleteUser(authUserId);
      throw new ServiceUnavailableException('No se pudo crear la cuenta');
    }
    return { authUserId, hashedToken };
  }

  /** Token para confirmar el correo de una cuenta sin confirmar; null si Supabase falla. */
  private async signupToken(
    client: SupabaseClient,
    email: string,
  ): Promise<string | null> {
    // GoTrue acepta un link de signup sin contraseña para una cuenta que ya
    // existe sin confirmar (verificado contra el proyecto real); los tipos
    // del SDK la piden igual.
    const { data, error } = await client.auth.admin.generateLink({
      type: 'signup',
      email,
    } as Parameters<typeof client.auth.admin.generateLink>[0]);
    if (error) {
      this.logger.error('No se pudo generar el link de confirmación', error);
      return null;
    }
    return data.properties.hashed_token;
  }

  /**
   * Un token nuevo para confirmar el correo de una cuenta que todavía no lo
   * confirmó (reenvío, CLI-242). null si la cuenta no existe, no tiene correo
   * o ya está confirmada: nunca crea una cuenta.
   */
  async createEmailConfirmation(
    authUserId: string,
  ): Promise<{ email: string; hashedToken: string } | null> {
    const client = this.requireClient('El reenvío no está configurado todavía');
    const { data: found, error: findError } =
      await client.auth.admin.getUserById(authUserId);
    const email = found?.user?.email;
    if (findError || !email || found.user.email_confirmed_at) {
      return null;
    }
    const hashedToken = await this.signupToken(client, email);
    if (!hashedToken) {
      throw new ServiceUnavailableException('No se pudo reenviar el correo');
    }
    return { email, hashedToken };
  }

  /**
   * Token para el link de "olvidé mi contraseña" (CLI-243). null si no hay
   * una cuenta con ese correo (por ejemplo, una creada solo con teléfono):
   * quien llama responde igual, sin revelar si existe.
   */
  async createRecoveryLink(email: string): Promise<string | null> {
    const client = this.requireClient(
      'La recuperación de contraseña no está configurada todavía',
    );
    const { data, error } = await client.auth.admin.generateLink({
      type: 'recovery',
      email,
    });
    if (error) {
      if (error.code === 'user_not_found' || error.status === 404) {
        return null;
      }
      this.logger.error('No se pudo generar el link de recuperación', error);
      throw new ServiceUnavailableException(
        'No se pudo generar el link de recuperación',
      );
    }
    return data.properties.hashed_token;
  }

  /**
   * Contraseña nueva elegida con el link de WhatsApp (CLI-244). Sirve igual
   * para cuentas de teléfono y de correo: va por id, no por credencial.
   */
  async setPassword(authUserId: string, password: string): Promise<void> {
    const client = this.requireClient(
      'El cambio de contraseña no está configurado todavía',
    );
    const { error } = await client.auth.admin.updateUserById(authUserId, {
      password,
    });
    if (!error) return;
    if (error.code === 'weak_password') throw weakPassword();
    this.logger.error(
      `No se pudo cambiar la contraseña (uid=${authUserId})`,
      error,
    );
    throw new ServiceUnavailableException('No se pudo cambiar la contraseña');
  }

  /** Borra una cuenta recién creada que no se pudo unir, o una que nadie usa. Nunca lanza. */
  async deleteUser(authUserId: string): Promise<void> {
    if (!this.client) return;
    const { error } = await this.client.auth.admin.deleteUser(authUserId);
    if (error) {
      this.logger.error(
        `No se pudo borrar la cuenta (uid=${authUserId})`,
        error,
      );
    }
  }

  private requireClient(message: string): SupabaseClient {
    if (!this.client) {
      throw new ServiceUnavailableException(message);
    }
    return this.client;
  }
}

type LoginCredential = { email: string } | { phone: string };

export interface SupabaseLogin {
  authUserId: string;
  hasSignedIn: boolean;
  usesGoogle: boolean;
}

/** Reconoce la cuenta que entra con ese correo o ese teléfono. */
function ownerOf(credential: LoginCredential): (user: User) => boolean {
  if ('email' in credential) {
    const email = credential.email.toLowerCase();
    return (user) => user.email === email;
  }
  // Supabase guarda el teléfono sin el "+".
  const phone = credential.phone.replace(/\D/g, '');
  return (user) => user.phone === phone;
}

function toLogin(user: User): SupabaseLogin {
  return {
    authUserId: user.id,
    hasSignedIn: !!user.last_sign_in_at,
    usesGoogle: user.app_metadata.providers?.includes('google') ?? false,
  };
}

export interface EmailSignup {
  authUserId: string;
  /** Token del link de confirmación (verifyOtp con token_hash). */
  hashedToken: string;
}
