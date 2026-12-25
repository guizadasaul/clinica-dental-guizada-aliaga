import type { ChatActor } from '../../domain/ChatActor.js';

/**
 * El paciente es siempre el del actor, que resolvió el backend con su sesión
 * o con su número (users → patients.user_id): ninguna herramienta acepta un
 * id ni un nombre de paciente.
 */
export function patientIdOf(actor: ChatActor): string | null {
  return actor.kind === 'user' ? actor.patientId : null;
}

export const NO_PROFILE = {
  error: 'no_patient_profile',
  note: 'El usuario todavía no tiene ficha de paciente en la clínica.',
};
