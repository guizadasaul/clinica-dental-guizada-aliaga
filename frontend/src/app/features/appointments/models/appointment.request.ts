/** Alguien que pidió hora y todavía no tiene ficha: lo mínimo para agendarlo. */
export interface AppointmentGuest {
  firstName: string;
  lastNamePaternal: string;
  /** E.164. No siempre se tiene: sin él no se le puede avisar de la cita. */
  phone?: string;
}

/**
 * CLI-148: cita que agenda el doctor desde su agenda (el doctor lo pone el
 * backend). Va el paciente o, si todavía no tiene ficha, sus datos: uno de los dos.
 */
export interface CreateDoctorAppointmentRequest {
  patientId?: string;
  guest?: AppointmentGuest;
  /** ISO con offset de Bolivia, ej. 2026-10-05T09:00:00-04:00. */
  appointmentDatetime: string;
  treatmentId?: string;
  durationMinutes?: number;
  notes?: string;
  /** CLI-264: paciente que llegó sin cita; acepta un horario de hoy que ya empezó. */
  walkIn?: boolean;
}

/** CLI-149/151: nuevo horario de una cita confirmada propia. Notas: si viene, reemplaza (vacío las borra). */
export interface RescheduleDoctorAppointmentRequest {
  appointmentDatetime: string;
  durationMinutes?: number;
  notes?: string;
}

/** CLI-195: horario que el doctor aparta de su agenda (el doctor lo pone el backend). */
export interface CreateTimeBlockRequest {
  /** ISO con offset de Bolivia, ej. 2026-10-06T14:00:00-04:00. */
  startsAt: string;
  endsAt: string;
  reason?: string;
}
