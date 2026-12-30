import type { PhoneLoginError } from './value-objects/PhoneLoginError';
import type { PhoneOwner } from './exceptions/PhoneTakenError';
import { User } from './User';
import { UserRole } from './value-objects/UserRole';

export interface UpsertUserData {
  authUserId: string;
  email: string | null;
  phone?: string;
  displayName: string | null;
  photoUrl: string | null;
}

export interface CreatePlaceholderUserData {
  displayName: string | null;
  phone: string | null;
  email?: string | null;
  role?: UserRole;
}

export interface LinkAuthIdentityData {
  authUserId: string;
  email: string | null;
  phone?: string;
  displayName: string | null;
  photoUrl: string | null;
}

export interface UpdateContactInfoData {
  email?: string;
  /** null lo quita. Lanza PhoneTakenError si es de otra persona activa. */
  phone?: string | null;
  displayName?: string;
  /** null limpia la marca (CLI-143). */
  phoneLoginError?: PhoneLoginError | null;
}

export interface UserRepository {
  findByAuthUserId(authUserId: string): Promise<User | null>;
  /** Por users.id (ej. el dueño de un número de WhatsApp vinculado, CLI-100). */
  findById(id: string): Promise<User | null>;
  /**
   * Usuarios activos cuyo teléfono, normalizado a E.164, es exactamente ese
   * número (CLI-146). Solo puede haber varios si ya estaba repetido antes de
   * que fuera único (User.phoneShared).
   */
  findActiveByPhone(e164: string): Promise<User[]>;
  /** De quién es ese número, sin contar a `exceptUserId`; null si está libre. */
  findPhoneOwner(
    phone: string,
    exceptUserId?: string,
  ): Promise<PhoneOwner | null>;
  /**
   * Cuentas de Supabase (auth_user_id) de personas dadas de baja que tenían
   * ese número: pueden seguir reteniéndolo como login.
   */
  findInactiveAccountsByPhone(phone: string): Promise<string[]>;
  /** Por correo, sin importar mayúsculas (CLI-181); null si nadie lo tiene. */
  findByEmail(email: string): Promise<User | null>;
  upsertByAuthUserId(data: UpsertUserData): Promise<User>;

  /** Crea un User "placeholder" sin identidad de Supabase (authUserId: null). */
  createPlaceholder(data: CreatePlaceholderUserData): Promise<User>;

  /**
   * Vincula una identidad de Supabase a un User existente sin cuenta reclamada.
   * UPDATE condicional (WHERE id = userId AND auth_user_id IS NULL) — devuelve
   * null si la fila ya tenía auth_user_id seteado, sin pisarlo.
   */
  linkAuthIdentity(
    userId: string,
    data: LinkAuthIdentityData,
  ): Promise<User | null>;

  /**
   * Separa de esa persona una cuenta que nunca usó, o la de alguien dado de
   * baja que vuelve con una ficha nueva. Solo si sigue siendo esa cuenta.
   */
  unlinkAuthIdentity(userId: string, authUserId: string): Promise<void>;

  /** Deja anotado que ya vio la guía de primeros pasos (solo la primera vez). */
  markGuideSeen(userId: string): Promise<void>;

  /**
   * Da o quita el permiso de administrador en el asistente. Solo a un
   * odontólogo y, para darlo, activo: false si esa fila no lo admite.
   */
  setChatAdminAccess(userId: string, enabled: boolean): Promise<boolean>;

  /** null si userId no existe. Lanza ConflictException si el email ya está en uso. */
  updateContactInfo(
    userId: string,
    data: UpdateContactInfoData,
  ): Promise<User | null>;
}

export const UserRepository = Symbol('UserRepository');
