/**
 * Enlaces para llamar o escribir por WhatsApp desde el panel, y los datos de
 * contacto de la clínica en un solo lugar (antes el número estaba repetido en
 * el inicio del paciente y en la landing).
 *
 * WhatsApp rompe cualquier emoji del parámetro `text` de wa.me (lo muestra
 * como "�"): los mensajes armados con esto van sin emoji. *negrita* y
 * _cursiva_ sí funcionan.
 */

export const CLINIC_CONTACT = {
  /** WhatsApp y teléfono de la clínica, en E.164 sin el "+". */
  phone: '59157744250',
  phoneLabel: '+591 577 44250',
  address: 'Edificio Guizada, 1er piso, Carmela Serruto entre Suárez Miranda y Waldo Ballivián',
  city: 'Quillacollo, Cochabamba',
  mapsUrl: 'https://maps.app.goo.gl/t5Nz2xa5k1kMkMeJ9',
} as const;

/** Solo los dígitos: "+591 700-12345" → "59170012345". */
function digitsOnly(phone: string): string {
  return phone.replaceAll(/\D/g, '');
}

/**
 * Número listo para marcar. Uno de 8 dígitos sin código de país es de
 * Bolivia (así se guardaban los viejos); el resto se usa tal cual.
 */
function dialable(phone: string | null | undefined): string | null {
  const digits = digitsOnly(phone ?? '');
  if (digits.length < 7) {
    return null;
  }
  return digits.length === 8 ? `591${digits}` : digits;
}

/** `tel:` para llamar; null si no hay un número usable. */
export function telHref(phone: string | null | undefined): string | null {
  const number = dialable(phone);
  return number ? `tel:+${number}` : null;
}

/** wa.me con el mensaje ya escrito; null si no hay un número usable. */
export function whatsappHref(phone: string | null | undefined, text?: string): string | null {
  const number = dialable(phone);
  if (!number) {
    return null;
  }
  return text ? `https://wa.me/${number}?text=${encodeURIComponent(text)}` : `https://wa.me/${number}`;
}

/** WhatsApp de la clínica con el mensaje ya escrito. */
export function clinicWhatsappHref(text: string): string {
  return `https://wa.me/${CLINIC_CONTACT.phone}?text=${encodeURIComponent(text)}`;
}
