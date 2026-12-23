import type { AppointmentNotice } from '../domain/NotificationRecipientsRepository';
import * as m from './notification-messages';

// 22/12/2026 12:00 en Bolivia (UTC-4).
const NOW = new Date('2026-12-22T16:00:00Z');

function appointment(
  overrides: Partial<AppointmentNotice> = {},
): AppointmentNotice {
  return {
    id: 'appt-1',
    start: new Date('2026-12-23T14:30:00Z'), // mañana 10:30
    createdAt: new Date('2026-12-20T12:00:00Z'),
    doctorUserId: 'doctor-1',
    doctorName: 'Dra. Marylu Aliaga',
    patientUserId: 'user-1',
    patientName: 'Juan Pérez',
    paymentAmount: 250,
    ...overrides,
  };
}

describe('notification-messages', () => {
  describe('fechas y horas en el huso de la clínica', () => {
    it('la hora va sin cero adelante', () => {
      expect(m.clinicTime(new Date('2026-12-23T12:30:00Z'))).toBe('8:30');
      expect(m.clinicTime(new Date('2026-12-23T22:05:00Z'))).toBe('18:05');
    });

    it('hoy, mañana o el día con su nombre', () => {
      expect(m.dayPhrase(new Date('2026-12-22T23:00:00Z'), NOW)).toBe('hoy');
      expect(m.dayPhrase(new Date('2026-12-23T12:00:00Z'), NOW)).toBe('mañana');
      expect(m.dayPhrase(new Date('2026-12-30T14:00:00Z'), NOW)).toBe(
        'el miércoles 30 de diciembre',
      );
    });

    it('a las 23:00 de Bolivia todavía es hoy aunque en UTC sea mañana', () => {
      expect(m.dayPhrase(new Date('2026-12-23T03:00:00Z'), NOW)).toBe('hoy');
    });

    it('los montos van como en la app', () => {
      expect(m.formatBs(1250)).toBe('Bs. 1.250,00');
    });
  });

  describe('doctorWithArticle', () => {
    it.each([
      ['Dra. Marylu Aliaga', 'la Dra. Marylu Aliaga'],
      ['Dr. Ariel Guizada', 'el Dr. Ariel Guizada'],
      ['Lucía Mamani', 'el Dr. Lucía Mamani'],
      ['  ', null],
      [null, null],
    ])('%s → %s', (name, expected) => {
      expect(m.doctorWithArticle(name)).toBe(expected);
    });
  });

  describe('avisos del doctor', () => {
    it('nueva reserva: paciente y cuándo, abre la agenda', () => {
      expect(m.bookingForDoctor(appointment(), NOW)).toEqual({
        title: 'Nueva cita reservada',
        body: 'Juan Pérez · Mañana a las 10:30',
        url: '/dashboard/agenda?dia=2026-12-23&cita=appt-1',
        tag: 'appointment-appt-1',
        urgency: 'high',
      });
    });

    it('nueva reserva sin nombre', () => {
      expect(
        m.bookingForDoctor(appointment({ patientName: null }), NOW).body,
      ).toMatch(/^Un paciente · /);
    });

    it('pago tardío sin horario: quién pagó y que le dé otra hora, abre Pacientes', () => {
      expect(
        m.latePaymentWithoutSlotForDoctor(appointment({ paymentAmount: 50 })),
      ).toEqual({
        title: 'Pago recibido sin horario',
        body: 'Juan Pérez pagó Bs. 50,00 de la consulta cuando su reserva ya había vencido. Ese horario ya estaba ocupado: dale otra hora.',
        url: '/dashboard/pacientes',
        tag: 'appointment-appt-1',
        urgency: 'high',
      });
    });

    it('pago tardío sin monto ni nombre', () => {
      expect(
        m.latePaymentWithoutSlotForDoctor(
          appointment({ paymentAmount: null, patientName: null }),
        ).body,
      ).toMatch(/^Un paciente pagó la consulta cuando/);
    });

    it('pago QR: quién y cuánto, abre Finanzas', () => {
      expect(
        m.qrPaymentForDoctor({
          id: 'charge-1',
          amount: 350,
          origin: 'patient',
          patientUserId: 'user-1',
          patientName: 'Juan Pérez',
          doctorUserId: 'doctor-1',
        }),
      ).toMatchObject({
        title: 'Pago recibido',
        body: 'Juan Pérez pagó Bs. 350,00 con QR.',
        url: '/dashboard/finanzas',
      });
    });

    it('resumen del día en singular y en plural', () => {
      const first = appointment({ start: new Date('2026-12-22T12:30:00Z') });
      expect(m.dailySummaryForDoctor([first]).body).toBe(
        'Tienes 1 cita, a las 8:30.',
      );
      expect(
        m.dailySummaryForDoctor([first, appointment(), appointment()]),
      ).toMatchObject({
        title: 'Tu día de hoy',
        body: 'Tienes 3 citas. La primera, a las 8:30.',
        url: '/dashboard',
      });
    });
  });

  describe('avisos del paciente', () => {
    it('pago de la reserva confirmado, con la cita y el doctor', () => {
      expect(m.bookingPaidForPatient(appointment(), NOW).body).toBe(
        'Recibimos tu pago de Bs. 250,00. Tu cita es mañana a las 10:30 con la Dra. Marylu Aliaga.',
      );
      expect(
        m.bookingPaidForPatient(
          appointment({ paymentAmount: null, doctorName: null }),
          NOW,
        ).body,
      ).toBe('Recibimos tu pago. Tu cita es mañana a las 10:30.');
    });

    it('cita agendada, reprogramada y cancelada por el doctor', () => {
      const later = appointment({
        start: new Date('2026-12-30T14:00:00Z'),
        doctorName: 'Dr. Ariel Guizada',
      });
      expect(m.appointmentScheduledForPatient(later, NOW)).toMatchObject({
        title: 'Tienes una cita nueva',
        body: 'El miércoles 30 de diciembre a las 10:00 con el Dr. Ariel Guizada.',
        url: '/dashboard/citas',
      });
      expect(m.appointmentRescheduledForPatient(later, NOW).body).toBe(
        'Ahora es el miércoles 30 de diciembre a las 10:00 con el Dr. Ariel Guizada.',
      );
      expect(m.appointmentCancelledForPatient(later, NOW)).toMatchObject({
        title: 'Tu cita fue cancelada',
        body: 'Era el miércoles 30 de diciembre a las 10:00 con el Dr. Ariel Guizada. Escríbenos para elegir otro horario.',
      });
    });

    it('recordatorios: el día anterior y el mismo día', () => {
      expect(m.reminderDayBefore(appointment())).toMatchObject({
        title: 'Tu cita es mañana',
        body: 'A las 10:30 con la Dra. Marylu Aliaga.',
        tag: 'appointment-appt-1',
      });
      expect(m.reminderSoon(appointment())).toMatchObject({
        title: 'Tu cita es hoy a las 10:30',
        body: 'Con la Dra. Marylu Aliaga. Te esperamos.',
        urgency: 'high',
      });
      expect(m.reminderSoon(appointment({ doctorName: null })).body).toBe(
        'Te esperamos en la clínica.',
      );
    });

    it('presupuesto y pago QR, sin nombrar tratamientos', () => {
      expect(m.quoteSharedForPatient('quote-1')).toEqual({
        title: 'Tienes un presupuesto nuevo',
        body: 'Revisa los tratamientos y los precios en la app.',
        url: '/dashboard/pagos',
        tag: 'quote-quote-1',
      });
      expect(
        m.qrPaymentForPatient({
          id: 'charge-1',
          amount: 100.5,
          origin: 'doctor',
          patientUserId: 'user-1',
          patientName: 'Juan Pérez',
          doctorUserId: null,
        }).body,
      ).toBe('Recibimos tu pago de Bs. 100,50. Gracias.');
    });
  });

  describe('avisos del admin', () => {
    it('comentario: el nombre del formulario público va en una línea y corto', () => {
      expect(m.testimonialForAdmin('Laura').body).toBe(
        'Laura dejó un comentario en la web.',
      );
      const long = m.testimonialForAdmin(`Ana\n${'x'.repeat(100)}`).body;
      expect(long).not.toContain('\n');
      expect(long.startsWith('Ana xxx')).toBe(true);
      expect(long).toContain('…');
      expect(m.testimonialForAdmin('   ').body).toBe(
        'Alguien dejó un comentario en la web.',
      );
    });

    it('doctor activado, con su título', () => {
      expect(m.doctorActivatedForAdmin('Dra. Ana Rojas')).toEqual({
        title: 'Cuenta activada',
        body: 'La Dra. Ana Rojas ya puede entrar a su panel.',
        url: '/dashboard/doctores',
      });
      expect(m.doctorActivatedForAdmin(null).body).toBe(
        'Un doctor nuevo ya puede entrar a su panel.',
      );
    });
  });

  it('aviso de prueba', () => {
    expect(m.testMessage()).toMatchObject({
      title: 'Avisos activados',
      url: '/dashboard',
    });
  });
});
