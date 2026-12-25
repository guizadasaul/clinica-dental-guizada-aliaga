import { InvalidActionPayloadError } from '../../domain/ChatActionHandler.js';

/**
 * Lee el payload guardado de una propuesta. Lo escribió el servidor, pero
 * vuelve de una columna JSON: cada campo se comprueba antes de pasarlo al
 * servicio. Cualquier forma inesperada corta la ejecución.
 */
export class PayloadReader {
  constructor(
    private readonly kind: string,
    private readonly payload: Record<string, unknown>,
  ) {}

  string(key: string): string {
    const value = this.payload[key];
    if (typeof value !== 'string' || value.length === 0) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  optionalString(key: string): string | undefined {
    return this.payload[key] === undefined ? undefined : this.string(key);
  }

  /** Un instante ISO válido, devuelto tal cual. */
  instant(key: string): string {
    const value = this.string(key);
    if (Number.isNaN(new Date(value).getTime())) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  integer(key: string): number {
    const value = this.payload[key];
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  /** Un monto: número finito y mayor que cero. */
  amount(key: string): number {
    const value = this.payload[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  optionalAmount(key: string): number | undefined {
    return this.payload[key] === undefined ? undefined : this.amount(key);
  }

  /** Un total que puede ser cero (un tratamiento sin costo). */
  nonNegative(key: string): number {
    const value = this.payload[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  /** Un texto o null (un dato que puede no existir, como el presupuesto abierto). */
  nullableString(key: string): string | null {
    return this.payload[key] === null ? null : this.string(key);
  }

  /** Lista de textos no vacíos. */
  strings(key: string): string[] {
    const value = this.payload[key];
    if (
      !Array.isArray(value) ||
      value.some((item) => typeof item !== 'string' || item.length === 0)
    ) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value as string[];
  }

  optionalStrings(key: string): string[] | undefined {
    return this.payload[key] === undefined ? undefined : this.strings(key);
  }

  /** Lista de enteros (las piezas). */
  integers(key: string): number[] {
    const value = this.payload[key];
    if (
      !Array.isArray(value) ||
      value.some((item) => typeof item !== 'number' || !Number.isInteger(item))
    ) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value as number[];
  }

  optionalIntegers(key: string): number[] | undefined {
    return this.payload[key] === undefined ? undefined : this.integers(key);
  }

  flag(key: string): boolean {
    return this.payload[key] === true;
  }

  /** Un objeto anidado, con su propio lector. */
  object(key: string): PayloadReader {
    const value = this.payload[key];
    if (!isPlainObject(value)) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return new PayloadReader(this.kind, value);
  }

  /** Una lista de objetos, cada uno con su propio lector. */
  objects(key: string): PayloadReader[] {
    const value = this.payload[key];
    if (!Array.isArray(value) || !value.every(isPlainObject)) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value.map((item) => new PayloadReader(this.kind, item));
  }

  /** Los nombres de los campos que trae. */
  keys(): string[] {
    return Object.keys(this.payload);
  }

  /** Un dato de la ficha tal como está guardado: texto (aunque sea vacío) o null. */
  nullableText(key: string): string | null {
    const value = this.payload[key];
    if (value !== null && typeof value !== 'string') {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value;
  }

  /** Uno de los valores permitidos. */
  oneOf<T extends string>(key: string, allowed: readonly T[]): T {
    const value = this.string(key);
    if (!(allowed as readonly string[]).includes(value)) {
      throw new InvalidActionPayloadError(this.kind);
    }
    return value as T;
  }

  optionalOneOf<T extends string>(
    key: string,
    allowed: readonly T[],
  ): T | undefined {
    return this.payload[key] === undefined
      ? undefined
      : this.oneOf(key, allowed);
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
