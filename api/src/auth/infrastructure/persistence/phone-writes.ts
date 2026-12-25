import { Prisma } from '@prisma/client';
import type { users } from '@prisma/client';
import { toE164 } from '../../../shared/phone.util';
import { PhoneTakenError } from '../../domain/exceptions/PhoneTakenError';
import type { PhoneOwner } from '../../domain/exceptions/PhoneTakenError';

/**
 * Única forma de escribir `users.phone`. Cada número es de una sola persona
 * activa (índice users_phone_active_key): por él reconoce el asistente a quien
 * escribe por WhatsApp.
 */

type UsersTable = Pick<Prisma.TransactionClient, 'users'>;
type PhoneTables = Pick<
  Prisma.TransactionClient,
  'users' | 'chat_channel_identities'
>;

/** Cómo se guarda un teléfono: E.164, o tal cual si no se reconoce como número. */
export function storedPhone(phone: string): string {
  return toE164(phone) ?? phone.trim();
}

/**
 * Personas activas con ese número. Se busca por los últimos 8 dígitos y se
 * compara normalizado, por si alguno quedó guardado en otro formato.
 */
export async function findActiveByPhone(
  db: UsersTable,
  phone: string,
): Promise<users[]> {
  const e164 = storedPhone(phone);
  const candidates = await db.users.findMany({
    where: { is_active: true, phone: { endsWith: e164.slice(-8) } },
  });
  return candidates.filter(
    (user) => user.phone && storedPhone(user.phone) === e164,
  );
}

/** De quién es el número, sin contar a `exceptUserId`; null si está libre. */
export async function findPhoneOwner(
  db: Pick<Prisma.TransactionClient, 'users' | 'patients'>,
  phone: string,
  exceptUserId?: string,
): Promise<PhoneOwner | null> {
  const owner = (await findActiveByPhone(db, phone)).find(
    (user) => user.id !== exceptUserId,
  );
  if (!owner) return null;
  // El nombre de la ficha, que es el que se ve en la lista de pacientes: el de
  // la cuenta puede ser otro (el de Google).
  const ficha = await db.patients.findUnique({
    where: { user_id: owner.id },
    select: {
      first_name: true,
      last_name_paternal: true,
      last_name_maternal: true,
    },
  });
  const name = ficha
    ? [ficha.first_name, ficha.last_name_paternal, ficha.last_name_maternal]
        .filter(Boolean)
        .join(' ')
    : owner.display_name;
  return { id: owner.id, name };
}

/**
 * Guarda el teléfono de una persona, o lo quita con null. Lanza
 * PhoneTakenError si es de otra. Si es el mismo que ya tenía no hace nada: un
 * número repetido de antes sigue marcado hasta que alguien lo corrija.
 */
export async function writeUserPhone(
  tx: PhoneTables,
  userId: string,
  phone: string | null,
): Promise<void> {
  const current = await tx.users.findUnique({
    where: { id: userId },
    select: { phone: true },
  });
  const previous = current?.phone ?? null;
  const next = phone ? storedPhone(phone) : null;
  if (previous === next) return;

  if (next) {
    const taken = (await findActiveByPhone(tx, next)).some(
      (user) => user.id !== userId,
    );
    if (taken) throw new PhoneTakenError();
  }
  try {
    await tx.users.update({
      where: { id: userId },
      data: { phone: next, phone_shared: false, updated_at: new Date() },
    });
  } catch (error: unknown) {
    throw isPhoneIndexViolation(error) ? new PhoneTakenError() : error;
  }
  // Cualquier otro número deja de ser esta persona, también si lo vinculó.
  await tx.chat_channel_identities.updateMany({
    where: {
      user_id: userId,
      revoked_at: null,
      ...(next && { external_id: { not: next } }),
    },
    data: { revoked_at: new Date() },
  });
  await settleSharedPhone(tx, previous);
}

/**
 * Un número repetido que quedó en una sola persona vuelve a ser suyo. Se llama
 * cuando otra lo deja: porque lo cambió o porque se dio de baja.
 */
export async function settleSharedPhone(
  db: UsersTable,
  phone: string | null,
): Promise<void> {
  if (!phone) return;
  const owners = await findActiveByPhone(db, phone);
  if (owners.length === 1 && owners[0].phone_shared) {
    await db.users.update({
      where: { id: owners[0].id },
      data: { phone_shared: false },
    });
  }
}

/** ¿El choque de unicidad es del teléfono? (`users` también tiene único el correo). */
export function isPhoneIndexViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002' &&
    `${error.message} ${JSON.stringify(error.meta ?? {})}`.includes(
      'users_phone_active_key',
    )
  );
}
