/** Quién tiene un número: nombre de su ficha (o de su cuenta) y si es del equipo. */
export interface PhoneOwner {
  id: string;
  name: string | null;
}

/**
 * El teléfono ya es de otra persona activa. Cada número pertenece a una sola:
 * por él reconoce el asistente a quien escribe por WhatsApp. `owner` es null
 * si lo rechazó la base (dos guardados a la vez).
 */
export class PhoneTakenError extends Error {
  constructor(readonly owner: PhoneOwner | null = null) {
    super('El teléfono ya es de otra persona');
    this.name = 'PhoneTakenError';
  }
}
