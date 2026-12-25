import { isAdminDelegate } from '../../domain/ChatActor.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import { ChatChannel } from '../../domain/ChatChannel.js';
import { ToolOutputWithLinks } from '../../domain/ChatLink.js';
import { assuranceAtLeast } from '../../domain/ToolContext.js';
import type { ToolContext } from '../../domain/ToolContext.js';
import { panelLinks } from './panel-links.js';

/** Lo que el modelo lee sobre lo de la clínica: la explicación la pone el sistema. */
export const CLINIC_NOT_HERE =
  'No se responde por este medio. El sistema agrega debajo de tu mensaje cómo verlo: no lo expliques tú ni des estos números como si fueran de la clínica.';

/**
 * true si escribe un doctor con el permiso de administrador por WhatsApp con
 * solo el número de su perfil: ahí no ve lo de la clínica entera.
 */
export function delegateWithoutLinkedNumber(
  actor: ChatActor,
  context?: ToolContext,
): context is ToolContext {
  return (
    context !== undefined &&
    isAdminDelegate(actor) &&
    context.channel === ChatChannel.WHATSAPP &&
    !assuranceAtLeast(context.assurance, 'linked')
  );
}

/**
 * Lo propio de un doctor (sus números del mes, sus saldos, sus tratamientos)
 * cuando tiene el permiso de administrador y escribe sin el número vinculado.
 * Con el modelo real, a «¿cuánto se cobró en la clínica?» respondía con los
 * números del propio doctor, como si fueran los de la clínica, y ni la guía
 * ni una nota en el resultado lo cambiaban. Por eso el resultado separa lo
 * suyo, y la explicación no depende del modelo: va en el texto del link a
 * «Mi perfil», que por WhatsApp sale escrito al final del mensaje. A
 * cualquier otro le devuelve los datos tal cual.
 */
export function withClinicNote(
  data: object,
  actor: ChatActor,
  context?: ToolContext,
): object {
  if (!delegateWithoutLinkedNumber(actor, context)) {
    return data;
  }
  return new ToolOutputWithLinks(
    { wholeClinic: CLINIC_NOT_HERE, onlyThisDoctor: data },
    [panelLinks.linkNumberForClinic(context.locale)],
  );
}
