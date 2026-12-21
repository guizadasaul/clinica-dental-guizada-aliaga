export const NotificationRecipientsRepository = Symbol(
  'NotificationRecipientsRepository',
);

/** Lo que hace falta de una cita para avisar al doctor y al paciente. */
export interface AppointmentNotice {
  id: string;
  start: Date;
  createdAt: Date;
  doctorUserId: string;
  /** Nombre público del doctor ("Dra. Marylu Aliaga"). */
  doctorName: string | null;
  /** null si la cita no tiene ficha vinculada (reserva sin cuenta). */
  patientUserId: string | null;
  /** Nombre y apellido del paciente, o del invitado que reservó. */
  patientName: string | null;
  paymentAmount: number | null;
}

/** Un cobro QR de presupuesto ya pagado. */
export interface QrChargeNotice {
  id: string;
  amount: number;
  /** Quién generó el QR: el paciente desde su panel, o el doctor. */
  origin: 'patient' | 'doctor';
  patientUserId: string;
  patientName: string;
  /** El doctor asignado al paciente, o el de su última cita; null si no hay. */
  doctorUserId: string | null;
}

export interface QuoteNotice {
  id: string;
  patientUserId: string;
}

export interface INotificationRecipientsRepository {
  findAppointment(appointmentId: string): Promise<AppointmentNotice | null>;
  findQrCharge(chargeId: string): Promise<QrChargeNotice | null>;
  findQuote(quoteId: string): Promise<QuoteNotice | null>;
  /** Citas confirmadas que empiezan en [from, to), de fichas sin eliminar. */
  findConfirmedAppointments(from: Date, to: Date): Promise<AppointmentNotice[]>;
  /** Administradores activos (hoy hay uno solo). */
  findAdminUserIds(): Promise<string[]>;
  /** Nombre del usuario (el público, si es doctor). */
  findUserName(userId: string): Promise<string | null>;
}
