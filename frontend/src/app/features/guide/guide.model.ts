import type { UserRole } from '../../auth/models/authenticated-user.model';
import type { TextPart } from '../../shared/utils/rich-text.util';

/** Los roles que tienen guía; el administrador no. */
export type GuideRole = Exclude<UserRole, 'admin'>;

/** Va en la dirección (`?paso=`): por eso, sin acentos. */
export type GuideStepId = 'telefono' | 'panel' | 'app' | 'avisos';

export interface GuideStep {
  readonly id: GuideStepId;
  readonly label: string;
}

export const GUIDE_STEPS: readonly GuideStep[] = [
  { id: 'telefono', label: 'Tu teléfono' },
  { id: 'panel', label: 'Tu panel' },
  { id: 'app', label: 'La app' },
  { id: 'avisos', label: 'Avisos' },
];

/** Una tarea del panel, paso a paso. */
export interface GuideTask {
  readonly title: string;
  readonly steps: readonly { readonly parts: readonly TextPart[] }[];
}

/** Una sección del panel y lo que se hace en ella. */
export interface GuideTopic {
  readonly icon: string;
  readonly title: string;
  readonly summary: string;
  readonly tasks: readonly GuideTask[];
  /** Ir a la sección; el asistente no tiene: está en todas las pantallas. */
  readonly link: { readonly label: string; readonly path: string } | null;
}

export const GUIDE_PATH = '/dashboard/guia';

/** Dónde queda la guía después de la primera vez. */
export const GUIDE_PLACE: Record<GuideRole, string> = {
  odontologist: 'Mi perfil',
  patient: 'Mis datos',
};

export function hasGuide(role: UserRole | null | undefined): role is GuideRole {
  return role === 'odontologist' || role === 'patient';
}
