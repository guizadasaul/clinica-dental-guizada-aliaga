/** El número de WhatsApp que la persona vinculó con un código. */
export interface WhatsappLink {
  id: string;
  channel: 'whatsapp';
  /** Solo los últimos dígitos: «•••• 4567». */
  number: string;
  verifiedAt: string;
}

/** GET /chat/channel-links/whatsapp y GET /admin/doctors/:id/whatsapp-assistant. */
export interface WhatsappAssistantStatus {
  /** false si el administrador le desactivó el asistente por WhatsApp. */
  enabled: boolean;
  link: WhatsappLink | null;
}

/** POST /chat/channel-links/whatsapp: el código para enviar desde el WhatsApp a vincular. */
export interface WhatsappLinkCode {
  code: string;
  expiresAt: string;
  /** El mensaje exacto que hay que enviar: «VINCULAR 123456». */
  command: string;
  /** El WhatsApp de la clínica, como se muestra: «+591 577 44250». */
  sendTo: string;
}
