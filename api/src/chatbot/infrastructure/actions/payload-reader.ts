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

  flag(key: string): boolean {
    return this.payload[key] === true;
  }
}
