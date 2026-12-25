import {
  changeAppointmentHref,
  contactChangeHref,
  reachableDoctorName,
  requestAppointmentHref,
  usualDoctor,
} from './patient-whatsapp';

const text = (href: string) => decodeURIComponent(href.split('text=')[1]);
const number = (href: string) => new URL(href).pathname.slice(1);

const CLINIC = '59157744250';
const LUCIA = { name: 'Dra. Lucía Mamani', whatsapp: '+59167402602' };
const APPOINTMENT = {
  appointmentDatetime: '2027-01-05T14:00:00.000Z',
  doctorName: LUCIA.name,
  doctorWhatsapp: LUCIA.whatsapp,
};

describe('patient-whatsapp', () => {
  describe('cambiar o cancelar una cita', () => {
    it('le escribe al doctor de esa cita y el mensaje dice cuál es', () => {
      const href = changeAppointmentHref('Ana Pérez', APPOINTMENT);

      expect(number(href)).toBe('59167402602');
      // A su doctor no hace falta decirle con quién es la cita.
      expect(text(href)).toBe(
        'Hola, soy Ana Pérez. Quiero cambiar o cancelar mi cita del martes, 5 de enero a las 10:00.',
      );
    });

    it.each([[null], [undefined], [''], ['123']])(
      'si el doctor no tiene un número que sirva (%s), va a la clínica y nombra al doctor',
      (doctorWhatsapp) => {
        const href = changeAppointmentHref('Ana Pérez', { ...APPOINTMENT, doctorWhatsapp });

        expect(number(href)).toBe(CLINIC);
        expect(text(href)).toBe(
          'Hola, soy Ana Pérez. Quiero cambiar o cancelar mi cita del martes, 5 de enero a las 10:00 con Dra. Lucía Mamani.',
        );
      },
    );

    it('sin nombre ni doctor el mensaje sigue siendo claro', () => {
      const href = changeAppointmentHref(null, { appointmentDatetime: '2027-01-05T14:00:00.000Z', doctorName: null });

      expect(number(href)).toBe(CLINIC);
      expect(text(href)).toMatch(/^Hola\. Quiero cambiar o cancelar mi cita del .+ a las 10:00\.$/);
    });
  });

  describe('pedir una cita', () => {
    it('con su doctor, le escribe a él', () => {
      const href = requestAppointmentHref('Ana', LUCIA);

      expect(number(href)).toBe('59167402602');
      expect(text(href)).toBe('Hola, soy Ana. Quiero pedir una cita.');
    });

    it('con el día y la hora que eligió, van en el mensaje', () => {
      const href = requestAppointmentHref('Ana', LUCIA, 'el lunes 4 a las 09:00');

      expect(text(href)).toBe('Hola, soy Ana. Quiero pedir una cita el lunes 4 a las 09:00.');
    });

    it('sin doctor conocido va a la clínica', () => {
      for (const doctor of [undefined, null]) {
        const href = requestAppointmentHref('Ana', doctor);

        expect(number(href)).toBe(CLINIC);
        expect(text(href)).toBe('Hola, soy Ana. Quiero pedir una cita.');
      }
    });

    it('si su doctor no tiene número va a la clínica y lo nombra', () => {
      const href = requestAppointmentHref('Ana', { name: 'Dr. Pavel', whatsapp: null }, 'el lunes 4 a las 09:00');

      expect(number(href)).toBe(CLINIC);
      expect(text(href)).toBe('Hola, soy Ana. Quiero pedir una cita con Dr. Pavel el lunes 4 a las 09:00.');
    });
  });

  describe('con quién se atiende', () => {
    const pavel = { doctorName: 'Dr. Pavel', doctorWhatsapp: '+59170000001' };
    const noNumber = { doctorName: 'Dra. Sin Número', doctorWhatsapp: null };

    it('el doctor de su próxima cita', () => {
      expect(usualDoctor([APPOINTMENT, pavel], [pavel])).toEqual(LUCIA);
    });

    it('sin próximas citas, el de su última visita', () => {
      expect(usualDoctor([], [pavel, APPOINTMENT])).toEqual({ name: 'Dr. Pavel', whatsapp: '+59170000001' });
    });

    it('primero uno al que se le pueda escribir', () => {
      expect(usualDoctor([noNumber], [pavel])).toEqual({ name: 'Dr. Pavel', whatsapp: '+59170000001' });
    });

    it('si ninguno tiene número, igual se sabe con quién se atiende', () => {
      expect(usualDoctor([noNumber], [])).toEqual({ name: 'Dra. Sin Número', whatsapp: null });
    });

    it('sin citas ni visitas, o mientras cargan, no hay doctor', () => {
      expect(usualDoctor([], [])).toBeNull();
      expect(usualDoctor(null, undefined)).toBeNull();
      expect(usualDoctor([{ doctorName: null }], [])).toBeNull();
    });
  });

  it('el nombre del doctor se dice solo si el pedido le llega a él', () => {
    expect(reachableDoctorName(LUCIA)).toBe('Dra. Lucía Mamani');
    expect(reachableDoctorName({ name: 'Dr. Pavel', whatsapp: null })).toBeNull();
    expect(reachableDoctorName({ name: 'Dr. Pavel', whatsapp: '123' })).toBeNull();
    expect(reachableDoctorName(null)).toBeNull();
  });

  it('un dato de contacto que no cambia solo se pide a la clínica', () => {
    const href = contactChangeHref('Ana', 'el correo con el que entro a mi cuenta');

    expect(number(href)).toBe(CLINIC);
    expect(text(href)).toBe('Hola, soy Ana. Quiero cambiar el correo con el que entro a mi cuenta.');
  });
});
