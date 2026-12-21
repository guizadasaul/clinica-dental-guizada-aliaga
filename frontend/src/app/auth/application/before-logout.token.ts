import { InjectionToken } from '@angular/core';

/**
 * Tareas que corren antes de cerrar la sesión, mientras el token todavía
 * sirve (por ejemplo, que este dispositivo deje de recibir los avisos push de
 * la cuenta). Se registran con `multi: true`. Un error en una no impide
 * cerrar la sesión.
 */
export const BEFORE_LOGOUT = new InjectionToken<ReadonlyArray<() => Promise<void>>>(
  'BEFORE_LOGOUT',
);
