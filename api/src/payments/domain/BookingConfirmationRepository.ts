export interface ConfirmBookingData {
  appointmentId: string;
  paidAt: Date;
  amount: number;
  qrId: string;
  guestFirstName: string;
  guestLastNamePaternal: string;
  guestLastNameMaternal: string | null;
  guestPhone: string;
  guestEmail: string | null;
  /**
   * CLI-257: tratamiento de la línea que se suma al presupuesto (el de la
   * cita o, si no tiene, la consulta por defecto). null: no se suma nada.
   */
  treatmentId: string | null;
}

export interface ConfirmedBooking {
  appointmentId: string;
  patientId: string;
  userId: string;
}

/** Un pago que llegó con la reserva ya vencida, igual registrado. */
export interface LatePaymentRecord extends ConfirmedBooking {
  /** true: el horario seguía libre y la cita quedó confirmada. false: hay que darle otra hora. */
  slotKept: boolean;
}

/** Nota de la cita pagada tarde cuando su horario ya lo tenía otra cita. */
export const LATE_PAYMENT_WITHOUT_SLOT_NOTE =
  'Pagó la consulta cuando la reserva ya había vencido y ese horario ya estaba ocupado: hay que darle otra hora.';

/**
 * Puerto transaccional que compone User (placeholder) + Patient + Appointment
 * en una sola operación al confirmarse el pago. Vive en payments/ (no en
 * auth/ ni patients/) porque ningún puerto existente acepta un handle de
 * transacción — threadearlo ahí filtraría Prisma al dominio de esos módulos.
 */
export interface IBookingConfirmationRepository {
  /** UPDATE condicional (WHERE id AND status='held'). null si el hold ya no estaba held (webhook duplicado). */
  confirmPaidBooking(
    data: ConfirmBookingData,
  ): Promise<ConfirmedBooking | null>;
  /**
   * El pago de una reserva que ya figuraba vencida. Registra igual al
   * paciente, la consulta y el pago; la cita queda confirmada si su horario
   * (y el teléfono del invitado) siguen libres, y si no queda vencida con
   * LATE_PAYMENT_WITHOUT_SLOT_NOTE. UPDATE condicional (WHERE id AND
   * status='expired' AND paid_at IS NULL): null si otro proceso ya lo registró.
   */
  recordLatePayment(
    data: ConfirmBookingData,
  ): Promise<LatePaymentRecord | null>;
}

export const BookingConfirmationRepository = Symbol(
  'IBookingConfirmationRepository',
);
