export type UserRole = 'odontologist' | 'patient' | 'admin';

export interface AuthenticatedUser {
  uid: string;
  /** users.id real del backend (CLI-60) — null hasta que /auth/sync o /auth/me resuelven, distinto de uid (que es el auth_user_id de Supabase). */
  id: string | null;
  email: string | null;
  displayName: string | null;
  photoURL: string | null;
  /** Teléfono de su ficha o de su perfil, en E.164; null si falta. */
  phone: string | null;
  /** Ese número también está en otra ficha (de antes de que fuera único). */
  phoneShared: boolean;
  /** Teléfono con el que entra a su cuenta; null si entra con correo o Google. */
  loginPhone: string | null;
  /** Cuándo se le abrió la guía. null: nunca; undefined: todavía no se sabe. */
  guideSeenAt?: string | null;
  role: UserRole | null;
}
