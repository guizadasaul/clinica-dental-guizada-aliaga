/**
 * Read model de una cita vista por el propio paciente (CLI-91, chatbot):
 * solo lo que le sirve al paciente, sin datos de otros pacientes ni del pago.
 */
export interface PatientAppointment {
  id: string;
  appointmentDatetime: Date;
  durationMinutes: number;
  doctorName: string | null;
  /**
   * El número del doctor de la cita, en E.164, para que el paciente le escriba
   * por WhatsApp si quiere cambiarla. null si el doctor no tiene uno válido o
   * está dado de baja. Es el mismo que la reserva pública ya muestra.
   */
  doctorWhatsapp: string | null;
  treatmentName: string | null;
  /** CLI-209: `confirmed`/`attended` = visita; `no_show` solo aparece en el registro de visitas del paciente. */
  status: string;
}
