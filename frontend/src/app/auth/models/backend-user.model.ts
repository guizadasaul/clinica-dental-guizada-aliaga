import type { UserRole } from './authenticated-user.model';

export interface BackendUser {
  id: string;
  authUserId: string;
  email: string | null;
  role: UserRole;
  displayName: string | null;
  phone: string | null;
  /** Su número también está en otra ficha: el asistente no reconoce a ninguna de las dos. */
  phoneShared: boolean;
  photoUrl: string | null;
  isActive: boolean;
  /** Cuándo se le abrió la guía de primeros pasos; null si todavía no. */
  guideSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
}
