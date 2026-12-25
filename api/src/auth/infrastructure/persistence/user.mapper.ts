import type { Prisma, users } from '@prisma/client';
import { User } from '../../domain/User.js';
import { UserRole } from '../../domain/value-objects/UserRole.js';
import type { CreatePlaceholderUserData } from '../../domain/UserRepository.js';
import { storedPhone } from './phone-writes.js';

export class UserMapper {
  static toDomain(record: users): User {
    return new User(
      record.id,
      record.auth_user_id,
      record.email,
      record.role as UserRole,
      record.display_name,
      record.phone,
      record.photo_url,
      record.is_active,
      record.created_at,
      record.updated_at,
      record.phone_shared,
      record.guide_seen_at,
      record.chat_whatsapp_enabled,
      record.chat_admin_access,
    );
  }

  static toPlaceholderCreateInput(
    data: CreatePlaceholderUserData,
  ): Prisma.usersCreateInput {
    return {
      auth_user_id: null,
      email: data.email ?? null,
      display_name: data.displayName,
      phone: data.phone ? storedPhone(data.phone) : null,
      role: data.role ?? UserRole.PATIENT,
    };
  }
}
