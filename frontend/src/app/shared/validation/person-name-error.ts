import { normalizeFullName, validatePersonName, PERSON_NAME_MAX_LENGTH } from './full-name.validator';

/** Lo mínimo que acepta la API para un nombre o un apellido. */
const MIN_NAME_LENGTH = 3;

/** Mensaje de un nombre o apellido obligatorio, o null si está bien. `label`: "El nombre", "El apellido". */
export function requiredPersonNameError(value: string, label: string): string | null {
  const err = validatePersonName(value);
  if (err === 'empty') return `${label} es obligatorio.`;
  if (err === 'invalid-chars') return `${label} solo puede tener letras.`;
  if (err === 'too-long') return `${label} no puede superar los ${PERSON_NAME_MAX_LENGTH} caracteres.`;
  if (normalizeFullName(value).length < MIN_NAME_LENGTH) {
    return `${label} tiene que tener al menos ${MIN_NAME_LENGTH} caracteres.`;
  }
  return null;
}
