import { HttpErrorResponse } from '@angular/common/http';

/** El motivo que manda la API (409 dato en uso, 400 dato inválido), o null si no trae uno. */
export function apiMessage(err: unknown): string | null {
  const message: unknown = err instanceof HttpErrorResponse ? err.error?.message : null;
  if (Array.isArray(message)) {
    return message.join(' ') || null;
  }
  return typeof message === 'string' && message.trim() ? message : null;
}
