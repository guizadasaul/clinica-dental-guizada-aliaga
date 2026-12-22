import { changeAppointmentHref, contactChangeHref, requestAppointmentHref } from './patient-whatsapp';

const text = (href: string) => decodeURIComponent(href.split('text=')[1]);

describe('patient-whatsapp', () => {
  it('el pedido de cambio dice qué cita es', () => {
    const href = changeAppointmentHref('Ana Pérez', {
      appointmentDatetime: '2027-01-05T14:00:00.000Z',
      doctorName: 'Dra. Lucía Mamani',
    });
    expect(href.startsWith('https://wa.me/59157744250?text=')).toBe(true);
    expect(text(href)).toBe(
      'Hola, soy Ana Pérez. Quiero cambiar o cancelar mi cita del martes, 5 de enero a las 10:00 con Dra. Lucía Mamani.',
    );
  });

  it('sin nombre ni doctor el mensaje sigue siendo claro', () => {
    const href = changeAppointmentHref(null, { appointmentDatetime: '2027-01-05T14:00:00.000Z', doctorName: null });
    expect(text(href)).toMatch(/^Hola\. Quiero cambiar o cancelar mi cita del .+ a las 10:00\.$/);
  });

  it('pedir cita y cambiar un dato', () => {
    expect(text(requestAppointmentHref('Ana'))).toBe('Hola, soy Ana. Quiero pedir una cita.');
    expect(text(requestAppointmentHref('Ana', 'con Dr. Pavel el lunes 4 a las 09:00'))).toBe(
      'Hola, soy Ana. Quiero pedir una cita con Dr. Pavel el lunes 4 a las 09:00.',
    );
    expect(text(contactChangeHref('Ana', 'el correo con el que entro a mi cuenta'))).toBe(
      'Hola, soy Ana. Quiero cambiar el correo con el que entro a mi cuenta.',
    );
  });
});
