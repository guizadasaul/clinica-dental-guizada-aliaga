import type { ChatActionKind } from '../../domain/ChatAction.js';
import type {
  ChatActionExecution,
  ChatActionHandler,
  ChatActionResult,
} from '../../domain/ChatActionHandler.js';
import type { ChatLink } from '../../domain/ChatLink.js';
import type { ChatLocale } from '../../domain/ChatLocale.js';
import type { ToolFeature } from '../../domain/toolPermissions.js';
import { panelLinks } from '../tools/panel-links.js';

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export type PatientScreen = (locale: ChatLocale, patientId: string) => ChatLink;

/** Lo que cambió entre la propuesta y la confirmación se vuelve a pedir. */
export const AGAIN = 'Pídemelo otra vez para ver los datos de ahora';

/** Acciones sobre un paciente: si no se pudo guardar, el botón lleva a su pantalla. */
export abstract class PatientActionHandler implements ChatActionHandler {
  abstract readonly kind: ChatActionKind;
  readonly requires?: ToolFeature;
  /** La pantalla del panel donde esto mismo se hace a mano. */
  protected abstract readonly screen: PatientScreen;

  abstract execute(
    execution: ChatActionExecution,
    payload: Record<string, unknown>,
  ): Promise<ChatActionResult>;

  manualLink(
    locale: ChatLocale,
    payload: Record<string, unknown> | null,
  ): ChatLink {
    const patientId = payload?.['patientId'];
    return typeof patientId === 'string' && UUID.test(patientId)
      ? this.screen(locale, patientId)
      : panelLinks.patients(locale);
  }
}
