import { toolFeature } from '../domain/toolPermissions';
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

/** true si la herramienta no depende de ningún interruptor, o si el suyo está encendido. */
export function isToolEnabled(toolName: ToolName): boolean {
  const feature = toolFeature(toolName);
  return feature === null || isFeatureEnabled(feature);
}
