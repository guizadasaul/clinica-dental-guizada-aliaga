import { HttpErrorResponse } from '@angular/common/http';
import type { AuthError } from '@supabase/supabase-js';
import { TimeoutError } from 'rxjs';

/** Un inicio de sesión rechazado, con el código de Supabase para ofrecer cómo seguir. */
export class AuthFailure extends Error {
  constructor(
    message: string,
    readonly code: string | undefined,
  ) {
    super(message);
  }
}

/** Sin señal, o el servidor no responde o está saturado: no dice nada sobre la cuenta. */
export function isConnectionError(error: unknown): boolean {
  return (
    error instanceof TimeoutError ||
    (error instanceof HttpErrorResponse && (error.status === 0 || error.status === 429 || error.status >= 500))
  );
}

const MESSAGES_BY_CODE: Record<string, string> = {
  invalid_credentials: 'Correo/teléfono o contraseña incorrectos.',
  user_already_exists: 'Ya existe una cuenta con este correo.',
  email_exists: 'Ya existe una cuenta con este correo.',
  weak_password: 'La contraseña debe tener al menos 8 caracteres.',
  email_not_confirmed: 'Confirma tu correo antes de iniciar sesión. Revisa tu bandeja de entrada.',
  same_password: 'La nueva contraseña debe ser diferente a la anterior.',
  over_email_send_rate_limit: 'Demasiados intentos. Espera unos minutos antes de volver a intentarlo.',
};

const MESSAGE_FALLBACKS: Array<[needle: string, message: string]> = [
  ['Invalid login credentials', 'Correo/teléfono o contraseña incorrectos.'],
  ['User already registered', 'Ya existe una cuenta con este correo.'],
  ['Password should be at least', 'La contraseña debe tener al menos 8 caracteres.'],
];

export function mapAuthError(error: unknown, fallback: string): string {
  const authError = error as Partial<AuthError> | null;
  const code = authError?.code;
  if (code && MESSAGES_BY_CODE[code]) {
    return MESSAGES_BY_CODE[code];
  }

  const message = authError?.message ?? '';
  const match = MESSAGE_FALLBACKS.find(([needle]) => message.includes(needle));
  return match ? match[1] : fallback;
}
