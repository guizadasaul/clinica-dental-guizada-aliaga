import { UserRole } from '../../../auth/domain/value-objects/UserRole.js';
import type { ChatActor } from '../../domain/ChatActor.js';
import type { JsonSchema } from '../../domain/ChatTool.js';

export const NO_ARGS = Object;
export const NO_PARAMETERS: JsonSchema = {
  type: 'object',
  properties: {},
  additionalProperties: false,
};

export const NOT_A_DOCTOR = { error: 'not_a_doctor' };

/**
 * El doctor es siempre el actor autenticado, y solo si su rol es odontólogo.
 * La matriz de permisos ya lo exige; esta es la segunda barrera, dentro de
 * cada herramienta, por si una queda mal clasificada.
 */
export function doctorIdOf(actor: ChatActor): string | null {
  return actor.kind === 'user' && actor.role === UserRole.ODONTOLOGIST
    ? actor.userId
    : null;
}

export function round2(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * «pieza 16» o «piezas 16, 26». Con la palabra pegada al número: en los evals,
 * con el número suelto, el modelo lo leyó como un monto («resina 16 Bs.»).
 */
export function teethLabel(teeth: readonly number[]): string {
  return `${teeth.length === 1 ? 'pieza' : 'piezas'} ${teeth.join(', ')}`;
}

const PAYMENT_METHOD_LABEL: Record<string, string> = {
  cash: 'efectivo',
  qr_baneco: 'QR',
};

/** Cómo se pagó, en palabras; los pagos viejos conservan su texto libre. */
export function paymentMethodLabel(method: string | null): string {
  return PAYMENT_METHOD_LABEL[method ?? ''] ?? method ?? 'sin dato';
}

/** Parámetro «patient» de las herramientas que trabajan sobre un paciente. */
export const PATIENT_PARAMETER = {
  type: 'string',
  minLength: 2,
  maxLength: 80,
  description:
    'Nombre del paciente tal como lo dijo el doctor; si hubo varios candidatos, nombre completo o con los últimos dígitos de su documento.',
};

/**
 * El mismo dato, sin la explicación: cuando varios pacientes coinciden, la
 * búsqueda ya le dice al modelo cómo elegir uno. Para las herramientas que
 * se sumaron después, así cada mensaje lleva menos texto.
 */
export const PATIENT_NAME_PARAMETER = {
  type: 'string',
  minLength: 2,
  maxLength: 80,
  description: 'nombre del paciente, como lo dijo el doctor',
};

export const DATE_PARAMETER = { type: 'string', description: 'YYYY-MM-DD' };
export const TIME_PARAMETER = {
  type: 'string',
  description: 'HH:mm, 24 horas',
};
