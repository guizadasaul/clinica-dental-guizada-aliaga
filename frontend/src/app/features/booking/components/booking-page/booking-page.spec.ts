import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { BookingPageComponent } from './booking-page';
import { BookingService } from '../../services/booking.service';
import type { Doctor } from '../../models/booking.model';
import { signal } from '@angular/core';
import { AuthService } from '../../../../auth/application/auth.service';

const DOCTOR: Doctor = {
  id: 'doctor-1',
  displayName: 'Dra. Ejemplo',
  specialty: 'Ortodoncia',
  bio: null,
  photoUrl: null,
  displayOrder: 0,
  isBookable: true,
  phone: null,
};

// Slot fijo, siempre en el futuro relativo al momento en que corre el test
// (no una fecha hardcodeada) — HoldCountdownComponent compara holdExpiresAt
// contra Date.now() real y emite (expired) apenas se renderiza si ya venció,
// lo que devolvía al paso 'slot' cada vez que el test corría después de esa
// hora del día.
const SLOT_ISO = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
const HOLD_EXPIRES_AT_ISO = new Date(Date.now() + 10 * 60 * 1000).toISOString();

function createBookingServiceStub(overrides: Record<string, unknown> = {}) {
  return {
    getDoctors: vi.fn().mockReturnValue(of([DOCTOR])),
    getAvailabilityRange: vi.fn().mockReturnValue(of({ from: '2026-09-16', days: 14, slotsByDate: {} })),
    holdSlot: vi.fn().mockReturnValue(
      of({ appointmentId: 'appt-1', slot: SLOT_ISO, holdExpiresAt: HOLD_EXPIRES_AT_ISO }),
    ),
    ...overrides,
  };
}

function createActivatedRouteStub(queryParams: Record<string, string> = {}) {
  return { snapshot: { queryParamMap: convertToParamMap(queryParams) } };
}

function setup(
  bookingService: ReturnType<typeof createBookingServiceStub>,
  queryParams: Record<string, string> = {},
  user: { role: string; displayName: string | null } | null = null,
) {
  TestBed.configureTestingModule({
    imports: [BookingPageComponent],
    providers: [
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AuthService, useValue: { currentUser: signal(user) } },
      { provide: BookingService, useValue: bookingService },
      { provide: ActivatedRoute, useValue: createActivatedRouteStub(queryParams) },
    ],
  });
  return TestBed.createComponent(BookingPageComponent);
}

async function settle(fixture: ReturnType<typeof setup>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('BookingPageComponent', () => {
  it('starts at the doctor step and loads the bookable doctors', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService);
    await settle(fixture);

    expect(bookingService.getDoctors).toHaveBeenCalled();
    expect(fixture.componentInstance['step']()).toBe('doctor');
    expect(fixture.componentInstance['doctors']()).toEqual([DOCTOR]);
  });

  it('choosing a doctor moves to the slot step and loads availability scoped to that doctor', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService);
    await settle(fixture);

    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);

    expect(fixture.componentInstance['step']()).toBe('slot');
    expect(bookingService.getAvailabilityRange).toHaveBeenCalledWith(
      expect.any(String),
      'doctor-1',
    );
  });

  it('en el paso de horarios pasa el nombre del doctor elegido al selector (CLI-164)', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService);
    await settle(fixture);

    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);

    expect(fixture.componentInstance['selectedDoctorName']()).toBe('Dra. Ejemplo');
  });

  it('selecting a slot holds it for the previously chosen doctor and moves to contact', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService);
    await settle(fixture);
    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);

    await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
    await settle(fixture);

    expect(bookingService.holdSlot).toHaveBeenCalledWith(SLOT_ISO, 'doctor-1');
    expect(fixture.componentInstance['step']()).toBe('contact');
  });

  it('"elegir otro doctor" desde un doctor sin turnos vuelve al selector (CLI-142)', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService);
    await settle(fixture);
    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);

    fixture.componentInstance['onChangeDoctor']();
    await settle(fixture);

    expect(fixture.componentInstance['step']()).toBe('doctor');
    expect(fixture.componentInstance['selectedDoctorId']()).toBeNull();
    // La lista ya estaba cargada: no se vuelve a pedir.
    expect(bookingService.getDoctors).toHaveBeenCalledTimes(1);
  });

  it('si se llegó con el doctor preelegido desde la landing, "elegir otro doctor" carga la lista', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService, { doctorId: 'doctor-1', slot: SLOT_ISO });
    await settle(fixture);

    fixture.componentInstance['onChangeDoctor']();
    await settle(fixture);

    expect(bookingService.getDoctors).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance['doctors']()).toEqual([DOCTOR]);
  });

  it('cada paso tiene su propio subtítulo en vez de uno fijo (CLI-166)', async () => {
    const fixture = setup(createBookingServiceStub());
    await settle(fixture);
    const subtitle = () => (fixture.nativeElement as HTMLElement).querySelector('.booking-page__subtitle')?.textContent;

    expect(subtitle()).toContain('Elige con qué doctor');
    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);
    expect(subtitle()).toContain('Elige el día y la hora');
    await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
    await settle(fixture);
    expect(subtitle()).toContain('Déjanos tus datos');
  });

  it('muestra el indicador de pasos con el paso actual (CLI-166)', async () => {
    const fixture = setup(createBookingServiceStub());
    await settle(fixture);
    fixture.componentInstance['onDoctorSelected']('doctor-1');
    await settle(fixture);

    const current = (fixture.nativeElement as HTMLElement).querySelector('[aria-current="step"]');
    expect(current?.textContent).toContain('Horario');
  });

  describe('límite de intentos (429, CLI-169)', () => {
    const tooMany = () => throwError(() => new HttpErrorResponse({ status: 429 }));
    const shownError = (fixture: ReturnType<typeof setup>) =>
      (fixture.nativeElement as HTMLElement).querySelector('.week-picker__error, .booking-page__error')?.textContent;

    it('al reservar el horario dice que se excedió el límite, no el error genérico', async () => {
      const bookingService = createBookingServiceStub({ holdSlot: vi.fn().mockReturnValue(tooMany()) });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);

      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);

      expect(shownError(fixture)).toContain('Superaste el límite de intentos de reserva');
      expect(shownError(fixture)).not.toContain('No pudimos reservar ese horario');
      expect(fixture.componentInstance['step']()).toBe('slot');
    });

    it('al enviar los datos también', async () => {
      const bookingService = createBookingServiceStub({ saveGuestContact: vi.fn().mockReturnValue(tooMany()) });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);
      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);

      await fixture.componentInstance['onContactSubmit']({} as never);
      await settle(fixture);

      expect(shownError(fixture)).toContain('Superaste el límite de intentos de reserva');
    });

    it('otros errores siguen mostrando el mensaje genérico', async () => {
      const bookingService = createBookingServiceStub({
        holdSlot: vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 }))),
      });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);

      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);

      expect(shownError(fixture)).toContain('No pudimos reservar ese horario');
    });
  });

  describe('cuando se acaba el tiempo o el horario se ocupa', () => {
    const notice = (fixture: ReturnType<typeof setup>) =>
      (fixture.nativeElement as HTMLElement).querySelector('.booking-page__notice')?.textContent ?? '';

    async function atPayment(overrides: Record<string, unknown> = {}) {
      const bookingService = createBookingServiceStub({
        saveGuestContact: vi.fn().mockReturnValue(of({ holdExpiresAt: HOLD_EXPIRES_AT_ISO })),
        checkout: vi
          .fn()
          .mockReturnValue(of({ qrId: 'qr-1', qrImageBase64: 'img', amount: 50, holdExpiresAt: HOLD_EXPIRES_AT_ISO })),
        ...overrides,
      });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);
      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);
      await fixture.componentInstance['onContactSubmit']({} as never);
      await settle(fixture);
      expect(fixture.componentInstance['step']()).toBe('payment');
      return { fixture };
    }

    it('en el QR, si el pago llegó justo al límite, muestra la cita confirmada', async () => {
      const getStatus = vi.fn().mockReturnValue(of({ status: 'confirmed', paid: true, holdExpiresAt: null }));
      const { fixture } = await atPayment({ getStatus });

      await fixture.componentInstance['onHoldExpired']();
      await settle(fixture);

      expect(getStatus).toHaveBeenCalledWith('appt-1');
      expect(fixture.componentInstance['step']()).toBe('confirmed');
    });

    it('en el QR, sin pago, vuelve a los horarios y dice que no pague otra vez si ya pagó', async () => {
      const { fixture } = await atPayment({
        getStatus: vi.fn().mockReturnValue(of({ status: 'expired', paid: false, holdExpiresAt: null })),
      });

      await fixture.componentInstance['onHoldExpired']();
      await settle(fixture);

      expect(fixture.componentInstance['step']()).toBe('slot');
      expect(notice(fixture)).toContain('Se acabó el tiempo para pagar');
      expect(notice(fixture)).toContain('no pagues otra vez');
      // Los horarios se ven: el aviso no reemplaza la lista.
      expect((fixture.nativeElement as HTMLElement).querySelector('.week-picker__error')).toBeNull();
    });

    it('si no se puede consultar el pago, igual vuelve a los horarios con el aviso', async () => {
      const { fixture } = await atPayment({
        getStatus: vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 }))),
      });

      await fixture.componentInstance['onHoldExpired']();
      await settle(fixture);

      expect(fixture.componentInstance['step']()).toBe('slot');
      expect(notice(fixture)).toContain('Se acabó el tiempo para pagar');
    });

    it('en los datos de contacto no consulta ningún pago', async () => {
      const getStatus = vi.fn();
      const bookingService = createBookingServiceStub({ getStatus });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);
      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);

      await fixture.componentInstance['onHoldExpired']();
      await settle(fixture);

      expect(getStatus).not.toHaveBeenCalled();
      expect(notice(fixture)).toContain('Se acabó el tiempo para completar la reserva');
    });

    it('un horario que se ocupó avisa por qué volvió, y elegir otro borra el aviso', async () => {
      const bookingService = createBookingServiceStub({
        holdSlot: vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409 }))),
      });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);

      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);
      expect(notice(fixture)).toContain('Ese horario ya no está disponible');

      bookingService.holdSlot.mockReturnValue(
        of({ appointmentId: 'appt-2', slot: SLOT_ISO, holdExpiresAt: HOLD_EXPIRES_AT_ISO }),
      );
      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);
      expect(fixture.componentInstance['notice']()).toBeNull();
    });

    it('si el horario venció al enviar los datos, vuelve a los horarios con el aviso', async () => {
      const bookingService = createBookingServiceStub({
        saveGuestContact: vi.fn().mockReturnValue(throwError(() => new HttpErrorResponse({ status: 410 }))),
      });
      const fixture = setup(bookingService);
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);
      await fixture.componentInstance['onSlotSelected'](SLOT_ISO);
      await settle(fixture);

      await fixture.componentInstance['onContactSubmit']({} as never);
      await settle(fixture);

      expect(fixture.componentInstance['step']()).toBe('slot');
      expect(notice(fixture)).toContain('El horario que elegiste ya venció');
    });
  });

  // El modal de la landing manda ?doctorId=&slot= cuando el visitante ya
  // eligió doctor y horario ahí — /reservar no debe repreguntar el doctor.
  it('with ?doctorId and ?slot in the URL, holds directly and skips the doctor/slot pickers', async () => {
    const bookingService = createBookingServiceStub();
    const fixture = setup(bookingService, {
      doctorId: 'doctor-1',
      slot: SLOT_ISO,
    });
    await settle(fixture);

    // La lista se pide igual (sin picker) para el nombre y el teléfono del doctor (CLI-166).
    expect(bookingService.getDoctors).toHaveBeenCalledTimes(1);
    expect(bookingService.holdSlot).toHaveBeenCalledWith(SLOT_ISO, 'doctor-1');
    expect(fixture.componentInstance['step']()).toBe('contact');
  });

  describe('con sesión iniciada', () => {
    // 5 de enero de 2027, 10:00 en Bolivia.
    const PATIENT_SLOT = '2027-01-05T14:00:00.000Z';

    async function choosePatientSlot(doctor: Doctor = DOCTOR) {
      const bookingService = createBookingServiceStub({ getDoctors: vi.fn().mockReturnValue(of([doctor])) });
      const fixture = setup(bookingService, {}, { role: 'patient', displayName: 'Ana Pérez' });
      await settle(fixture);
      fixture.componentInstance['onDoctorSelected']('doctor-1');
      await settle(fixture);
      await fixture.componentInstance['onSlotSelected'](PATIENT_SLOT);
      await settle(fixture);
      return { fixture, bookingService, root: fixture.nativeElement as HTMLElement };
    }

    it('"Volver" lleva al panel, no a la página de la clínica', async () => {
      const fixture = setup(createBookingServiceStub(), {}, { role: 'odontologist', displayName: 'Dr. X' });
      await settle(fixture);

      const back = (fixture.nativeElement as HTMLElement).querySelector('.booking-page__home-link')!;
      expect(back.textContent).toContain('Volver a tu panel');
      expect(back.getAttribute('href')).toBe('/dashboard');
    });

    it('un paciente con cuenta no reserva como invitado: pide ese horario por WhatsApp, ya escrito', async () => {
      const { root, bookingService, fixture } = await choosePatientSlot();

      expect(bookingService.holdSlot).not.toHaveBeenCalled();
      expect(fixture.componentInstance['step']()).toBe('slot');
      expect(root.querySelector('.booking-page__patient-when')?.textContent).toContain(
        'Dra. Ejemplo · martes, 5 de enero a las 10:00',
      );
      // Ese doctor no tiene número: va a la clínica, y el mensaje dice con quién.
      const cta = root.querySelector<HTMLAnchorElement>('.booking-page__patient-cta')!;
      expect(new URL(cta.href).pathname).toBe('/59157744250');
      expect(new URL(cta.href).searchParams.get('text')).toBe(
        'Hola, soy Ana Pérez. Quiero pedir una cita con Dra. Ejemplo el martes, 5 de enero a las 10:00.',
      );
      expect(root.querySelector('.booking-page__patient-hint')?.textContent?.trim()).toBe(
        'Como ya tienes cuenta, la clínica te confirma el horario por WhatsApp. El mensaje ya lleva el día y la hora.',
      );
    });

    it('si el doctor que eligió tiene WhatsApp, el pedido le llega a él', async () => {
      const { root } = await choosePatientSlot({ ...DOCTOR, phone: '+59167402602' });

      const cta = root.querySelector<HTMLAnchorElement>('.booking-page__patient-cta')!;
      expect(new URL(cta.href).pathname).toBe('/59167402602');
      expect(new URL(cta.href).searchParams.get('text')).toBe(
        'Hola, soy Ana Pérez. Quiero pedir una cita el martes, 5 de enero a las 10:00.',
      );
      expect(root.querySelector('.booking-page__patient-hint')?.textContent?.trim()).toBe(
        'Como ya tienes cuenta, Dra. Ejemplo te confirma el horario por WhatsApp. El mensaje ya lleva el día y la hora.',
      );
    });

    it('"Elegir otro horario" vuelve a los horarios; cambiar de doctor también lo descarta', async () => {
      const { root, fixture } = await choosePatientSlot();

      root.querySelector<HTMLButtonElement>('.booking-page__patient-back')!.click();
      await settle(fixture);
      expect(root.querySelector('.booking-page__patient')).toBeNull();

      await fixture.componentInstance['onSlotSelected'](PATIENT_SLOT);
      fixture.componentInstance['onChangeDoctor']();
      await settle(fixture);
      expect(fixture.componentInstance['patientSlot']()).toBeNull();
    });
  });
});
