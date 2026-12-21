import { CLINIC_CONTACT, clinicWhatsappHref, telHref, whatsappHref } from './contact-links.util';

describe('contact-links.util', () => {
  it('telHref acepta el número como lo escribe la gente', () => {
    expect(telHref('+591 700-12345')).toBe('tel:+59170012345');
    expect(telHref('70012345')).toBe('tel:+59170012345');
    expect(telHref('+54 9 11 5555 1234')).toBe('tel:+5491155551234');
  });

  it('sin un número usable no hay enlace', () => {
    expect(telHref(null)).toBeNull();
    expect(telHref('—')).toBeNull();
    expect(whatsappHref(undefined, 'Hola')).toBeNull();
  });

  it('whatsappHref escribe el mensaje codificado', () => {
    expect(whatsappHref('70012345', 'Hola, soy Ana')).toBe(
      'https://wa.me/59170012345?text=Hola%2C%20soy%20Ana',
    );
    expect(whatsappHref('+59170012345')).toBe('https://wa.me/59170012345');
  });

  it('clinicWhatsappHref usa el número de la clínica', () => {
    expect(clinicWhatsappHref('Hola')).toBe(`https://wa.me/${CLINIC_CONTACT.phone}?text=Hola`);
  });
});
