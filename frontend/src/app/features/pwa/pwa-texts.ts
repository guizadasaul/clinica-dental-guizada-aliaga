import type { UserRole } from '../../auth/models/authenticated-user.model';
import type { PushFailure, PushStatus } from './services/push-notifications.service';
import type { MobileBrowser } from './utils/mobile-browser.util';

/**
 * Textos que comparten las piezas de la app instalable (la tarjeta de Inicio
 * y la sección "La app en este dispositivo"), para que digan lo mismo en cada
 * lugar.
 */

/** El estado de los avisos en una palabra. Sin entrada: aquí no hay avisos que configurar. */
export const STATUS_LABEL: Partial<Record<PushStatus, string>> = {
  on: 'Activadas',
  off: 'Desactivadas',
  blocked: 'Bloqueadas',
};

/** Lo que se dice cuando el cambio no se pudo hacer. */
export const FAILURE_TEXT: Record<PushFailure, string> = {
  enable: 'No se pudieron activar. Revisa tu conexión y prueba de nuevo.',
  disable: 'No se pudieron desactivar. Revisa tu conexión y prueba de nuevo.',
};

/** Para qué le sirven los avisos a cada rol, en una línea. */
export const ROLE_BENEFIT: Record<UserRole, string> = {
  odontologist: 'Entérate al momento de cada reserva y de cada pago con QR.',
  patient: 'Te recordamos tus citas y te avisamos de cualquier cambio.',
  admin: 'Te avisamos cuando haya un comentario por aprobar o un doctor active su cuenta.',
};

/** Dónde encuentra cada rol las filas "Instalar la app" y "Notificaciones". */
export const ROLE_SETTINGS_PLACE: Record<UserRole, string> = {
  odontologist: 'en Mi perfil',
  patient: 'en Mis datos',
  admin: 'en Mi perfil',
};

/**
 * Aquí no hay avisos, pero en Chrome sí: el navegador de otra app en Android.
 * En el iPhone, la app instalada se presenta igual que uno de esos: ahí no hay
 * que mandar a nadie a Chrome.
 */
export function worksInChrome(device: { readonly isIos: boolean; readonly browser: MobileBrowser }): boolean {
  return !device.isIos && device.browser === 'embedded';
}
