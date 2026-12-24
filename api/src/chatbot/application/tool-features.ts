import type { ToolContext } from '../domain/ToolContext';
import {
  proposalsReachable,
  replacedFeature,
  toolFeature,
} from '../domain/toolPermissions';
import type { ToolFeature, ToolName } from '../domain/toolPermissions';

const FEATURE_ENV: Record<ToolFeature, string> = {
  actions: 'CHAT_ACTIONS_ENABLED',
};

/**
 * Interruptores de entorno. Apagados salvo que valgan exactamente "true":
 * una función nueva se prueba en staging antes de encenderla en producción.
 */
export function isFeatureEnabled(feature: ToolFeature): boolean {
  return process.env[FEATURE_ENV[feature]] === 'true';
}

/** true si desde ahí se pueden dejar propuestas de esa función. */
export function canProposeFrom(
  feature: ToolFeature,
  context: Pick<ToolContext, 'channel' | 'assurance'>,
): boolean {
  return isFeatureEnabled(feature) && proposalsReachable(context);
}

/**
 * true si la herramienta no depende de ningún interruptor, o si el suyo está
 * encendido. La que ocupa el lugar de las propuestas existe solo donde no
 * las hay.
 */
export function isToolEnabled(
  toolName: ToolName,
  context: Pick<ToolContext, 'channel' | 'assurance'>,
): boolean {
  const replaced = replacedFeature(toolName);
  if (replaced) {
    return !canProposeFrom(replaced, context);
  }
  const feature = toolFeature(toolName);
  return feature === null || isFeatureEnabled(feature);
}
