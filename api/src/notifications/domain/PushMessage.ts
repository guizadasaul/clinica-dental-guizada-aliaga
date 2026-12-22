/**
 * Un aviso push. Se ve en la pantalla bloqueada: nunca lleva diagnósticos,
 * nombres de tratamientos ni nada clínico.
 */
export interface PushMessage {
  title: string;
  body: string;
  /** Adónde lleva tocarlo, dentro de la app (`/dashboard/agenda`, `/dashboard/citas`…). */
  url: string;
  /** Avisos con el mismo tag se reemplazan en el celular en vez de apilarse. */
  tag?: string;
  /** `high` para lo que conviene ver ya (una reserva, un pago). */
  urgency?: 'normal' | 'high';
}
