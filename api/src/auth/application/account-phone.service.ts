import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { UserRepository } from '../domain/UserRepository';
import type { UserRepository as IUserRepository } from '../domain/UserRepository';
import { PhoneTakenError } from '../domain/exceptions/PhoneTakenError';
import type { PhoneOwner } from '../domain/exceptions/PhoneTakenError';
import { PhoneLoginError } from '../domain/value-objects/PhoneLoginError';
import type { PhoneLoginResult } from '../domain/value-objects/PhoneLoginError';
import { SupabaseAdminService } from '../infrastructure/SupabaseAdminService';
import { toE164, toLoginE164 } from '../../shared/phone.util';

/**
 * Quién lee el mensaje cuando el número ya es de otra persona: el equipo ve de
 * quién es para corregirlo; el propio paciente, nunca.
 */
export type PhoneAudience = 'patient-file' | 'team' | 'self';

function takenMessage(
  owner: PhoneOwner | null,
  audience: PhoneAudience,
): string {
  if (audience === 'self') {
    return 'Ese número ya está en otra ficha. Escríbele a la clínica para corregirlo.';
  }
  const who = owner?.name ?? 'otra persona';
  if (audience === 'team') {
    return `Ese teléfono ya es de ${who}. Cada número puede ser de una sola persona.`;
  }
  return `Ese teléfono ya es de ${who}. Si es de un familiar, deja vacío el teléfono del paciente y pon el número en el contacto de emergencia.`;
}

/**
 * Las reglas del teléfono de una persona, en un solo lugar: un número es de
 * una sola persona activa y, si tiene cuenta, es también con el que puede
 * iniciar sesión (Supabase Auth). Lo usan la ficha del paciente, los doctores
 * y el registro por invitación.
 */
@Injectable()
export class AccountPhoneService {
  constructor(
    @Inject(UserRepository) private readonly userRepo: IUserRepository,
    private readonly supabase: SupabaseAdminService,
  ) {}

  /** 409 si el número ya es de otra persona activa. */
  async assertFree(
    phone: string,
    audience: PhoneAudience,
    exceptUserId?: string,
  ): Promise<void> {
    const owner = await this.userRepo.findPhoneOwner(phone, exceptUserId);
    if (owner) {
      throw new ConflictException(takenMessage(owner, audience));
    }
  }

  /** Corre un guardado y traduce el choque de dos guardados a la vez a un 409. */
  async saving<T>(audience: PhoneAudience, work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error: unknown) {
      if (error instanceof PhoneTakenError) {
        throw new ConflictException(takenMessage(error.owner, audience));
      }
      throw error;
    }
  }

  /**
   * Antes de cambiar el teléfono de una persona que ya existe: comprueba que
   * esté libre y lo habilita como login si tiene cuenta. Se llama antes de
   * guardar nada, así un número que no se puede usar rechaza el cambio entero
   * (CLI-143) en vez de dejarlo a medias.
   *
   * Devuelve la marca para users.phone_login_error: null si quedó habilitado,
   * el motivo si no, o undefined si la persona todavía no tiene cuenta.
   */
  async prepareChange(
    userId: string,
    phone: string,
    audience: PhoneAudience,
  ): Promise<PhoneLoginError | null | undefined> {
    const user = await this.userRepo.findById(userId);
    const changed = toE164(phone) !== toE164(user?.phone ?? '');
    if (changed) {
      await this.assertFree(phone, audience, userId);
    }
    if (!user?.authUserId) {
      return undefined;
    }
    const result = await this.enableLogin(user.authUserId, phone);
    if (result.ok) {
      return null;
    }
    if (changed && result.reason === PhoneLoginError.PHONE_IN_USE) {
      throw new ConflictException(
        'Ese teléfono ya está registrado en otra cuenta, así que no se puede usar para iniciar sesión. Usa otro número.',
      );
    }
    return result.reason;
  }

  /** Quitar el teléfono dejaría afuera a quien entra a su cuenta con él. */
  async assertCanRemove(userId: string): Promise<void> {
    const user = await this.userRepo.findById(userId);
    if (user?.phone && (await this.isOnlyLogin(user.authUserId))) {
      throw new BadRequestException(
        'Entra a su cuenta con este teléfono, así que no se puede quitar. Cámbialo por otro número.',
      );
    }
  }

  /** ¿El teléfono es lo único con lo que entra? Entonces no lo cambia por su cuenta. */
  async isOnlyLogin(authUserId: string | null): Promise<boolean> {
    return (
      authUserId !== null &&
      (await this.supabase.hasEmailLogin(authUserId)) === false
    );
  }

  /** Después de quitarlo de la ficha: el número queda libre para otra cuenta. */
  async releaseLogin(
    authUserId: string | null,
    phone: string | null,
  ): Promise<void> {
    if (authUserId && phone) {
      await this.supabase.releasePhone(authUserId, toLoginE164(phone));
    }
  }

  /** Habilita el número como login de una cuenta. Nunca lanza. */
  async enableLogin(
    authUserId: string,
    phone: string,
  ): Promise<PhoneLoginResult> {
    const e164 = toLoginE164(phone);
    const result = await this.supabase.setConfirmedPhone(authUserId, e164);
    if (
      result.ok ||
      result.reason !== PhoneLoginError.PHONE_IN_USE ||
      !(await this.releaseFromInactive(e164))
    ) {
      return result;
    }
    return this.supabase.setConfirmedPhone(authUserId, e164);
  }

  /** Cuenta nueva por teléfono + contraseña (CLI-27). 409 si el número ya tiene una. */
  async createAccount(phoneE164: string, password: string): Promise<void> {
    try {
      await this.supabase.createPhoneUser(phoneE164, password);
    } catch (error: unknown) {
      if (
        !(error instanceof ConflictException) ||
        !(await this.releaseFromInactive(phoneE164))
      ) {
        throw error;
      }
      await this.supabase.createPhoneUser(phoneE164, password);
    }
  }

  /**
   * Un paciente eliminado o un doctor dado de baja sigue reteniendo su número
   * en Supabase, y nadie más podría registrarse con él. Su cuenta no se borra:
   * solo suelta el número. true si había alguno que soltar.
   */
  private async releaseFromInactive(phoneE164: string): Promise<boolean> {
    const accounts = await this.userRepo.findInactiveAccountsByPhone(phoneE164);
    const released = await Promise.all(
      accounts.map((id) => this.supabase.releasePhone(id, phoneE164)),
    );
    return released.includes(true);
  }
}
