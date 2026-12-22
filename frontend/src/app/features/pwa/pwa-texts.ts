import type { UserRole } from '../../auth/models/authenticated-user.model';
import type { PushStatus } from './services/push-notifications.service';

/**
 * Textos que comparten las piezas de la app instalable (la tarjeta de Inicio,
 * las filas del menú del administrador y la sección "La app en este
 * dispositivo"), para que digan lo mismo en cada lugar.
 */

/** El estado de los avisos en una palabra. Sin entrada: aquí no hay avisos que configurar. */
export const STATUS_LABEL: Partial<Record<PushStatus, string>> = {
  on: 'Activadas',
  off: 'Desactivadas',
  blocked: 'Bloqueadas',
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
  admin: 'en el menú de tu cuenta',
};
