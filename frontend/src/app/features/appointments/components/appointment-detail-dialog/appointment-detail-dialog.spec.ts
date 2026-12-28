import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { AppointmentDetailDialogComponent } from './appointment-detail-dialog';
import { AppointmentsService } from '../../services/appointments.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AppointmentAgendaItem } from '../../models/appointment.model';

const FUTURE = new Date(Date.now() + 7 * 86_400_000).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();

function appointment(overrides: Partial<AppointmentAgendaItem> = {}): AppointmentAgendaItem {
  return {
    id: 'appt-1',
    appointmentDatetime: FUTURE,
    status: 'confirmed',
    patientId: 'p-1',
    patientFirstName: 'Juana',
    patientLastNamePaternal: 'Perez',
    patientPhone: '70011122',
    patientEmail: null,
    guestFirstName: null,
    guestLastNamePaternal: null,
    guestPhone: null,
    doctorId: 'doctor-a',
    doctorName: 'Dr. Saul',
    doctorColor: null,
    durationMinutes: 60,
    source: 'doctor',
    treatmentId: 't-1',
    treatmentName: 'Control de ortodoncia',
    notes: 'traer radiografía',
    cancelledAt: null,
    ...overrides,
  };
}

const PATIENTS = [
  { phone: null, patient: { id: 'p-9', firstName: 'Zoe', lastNamePaternal: 'Arias', lastNameMaternal: null, phone: null, dni: null, assignedDoctorId: null } },
  { phone: null, patient: { id: 'p-2', firstName: 'Lucía', lastNamePaternal: 'Vargas', lastNameMaternal: null, phone: '+59170012345', dni: null, assignedDoctorId: 'doctor-a' } },
];

function setup(
  appt: AppointmentAgendaItem = appointment(),
  cancelResult?: unknown,
  currentExam: unknown = { id: 'exam-1' },
) {
  const appointmentsService = {
    cancelByDoctor: vi.fn().mockReturnValue(cancelResult ?? of({ ...appt, status: 'cancelled' })),
    markNoShow: vi.fn().mockReturnValue(of({ ...appt, status: 'no_show' })),
    linkPatient: vi.fn().mockReturnValue(of({ ...appt, patientId: 'p-2' })),
    undoNoShow: vi.fn().mockReturnValue(of({ ...appt, status: 'confirmed' })),
  };
  const getAll = vi.fn().mockReturnValue(of(PATIENTS));
  TestBed.configureTestingModule({
    imports: [AppointmentDetailDialogComponent],
    providers: [
      provideRouter([]),
      { provide: AuthService, useValue: { currentUser: () => ({ id: 'doctor-a' }) } },
      { provide: AppointmentsService, useValue: appointmentsService },
      {
        provide: PatientsService,
        useValue: {
          getAll,
          getCurrentDentalExam: () =>
            currentExam instanceof Error ? throwError(() => currentExam) : of(currentExam),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(AppointmentDetailDialogComponent);
  fixture.componentRef.setInput('appointment', appt);
  fixture.detectChanges();
  return { fixture, appointmentsService, getAll };
}

function button(fixture: ComponentFixture<AppointmentDetailDialogComponent>, label: string) {
  return [
    ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('button'),
  ].find((b) => b.textContent?.includes(label));
}

describe('AppointmentDetailDialogComponent (CLI-151)', () => {
  it('muestra paciente, teléfono, tratamiento, origen y notas', () => {
    const { fixture } = setup();
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Juana Perez');
    expect(text).toContain('70011122');
    expect(text).toContain('Control de ortodoncia');
    expect(text).toContain('Agendada por el doctor');
    expect(text).toContain('traer radiografía');
    expect(text).toContain('60 min');
  });

  it('una consulta web se identifica como tal', () => {
    const { fixture } = setup(
      appointment({ source: 'public_web', notes: null, treatmentName: null }),
    );

    expect(fixture.nativeElement.textContent).toContain('Consulta reservada por la web');
  });

  it('emite registrar tratamiento, reprogramar y cerrar', async () => {
    const { fixture } = setup();
    await fixture.whenStable();
    fixture.detectChanges();
    const registerTreatment = vi.fn();
    const reschedule = vi.fn();
    const closed = vi.fn();
    fixture.componentInstance.registerTreatment.subscribe(registerTreatment);
    fixture.componentInstance.reschedule.subscribe(reschedule);
    fixture.componentInstance.closed.subscribe(closed);

    button(fixture, 'Registrar tratamiento')!.click();
    button(fixture, 'Reprogramar')!.click();
    (fixture.nativeElement.querySelector('.detail-modal') as HTMLElement).click();

    expect(registerTreatment).toHaveBeenCalledWith('p-1');
    expect(reschedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'appt-1' }));
    expect(closed).toHaveBeenCalled();
  });

  it('una cita pasada no se reprograma ni se cancela', () => {
    const { fixture } = setup(appointment({ appointmentDatetime: PAST }));

    expect(button(fixture, 'Registrar tratamiento')).toBeTruthy();
    expect(button(fixture, 'Reprogramar')).toBeFalsy();
    expect(button(fixture, 'Cancelar cita')).toBeFalsy();
  });

  it('sin diagnóstico no deja registrar un tratamiento y explica por qué', async () => {
    const { fixture } = setup(appointment(), undefined, null);
    await fixture.whenStable();
    fixture.detectChanges();
    const registerTreatment = vi.fn();
    fixture.componentInstance.registerTreatment.subscribe(registerTreatment);

    const btn = button(fixture, 'Registrar tratamiento')!;
    btn.click();

    expect(btn.disabled).toBe(true);
    expect(registerTreatment).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('aún no tiene diagnóstico');
  });

  it('si no se puede verificar el diagnóstico, el botón queda deshabilitado', async () => {
    const { fixture } = setup(appointment(), undefined, new Error('boom'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(button(fixture, 'Registrar tratamiento')!.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('No se pudo verificar el diagnóstico');
  });

  it('sin diagnóstico lleva a registrarlo, en la ficha del paciente', async () => {
    const { fixture } = setup(appointment(), undefined, null);
    await fixture.whenStable();
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector<HTMLAnchorElement>('.detail-modal__hint-link')!;
    expect(link.textContent).toContain('Registrar diagnóstico');
    expect(link.getAttribute('href')).toBe('/dashboard/pacientes/p-1/diagnostico?modo=registrar');
  });

  it('llamar, WhatsApp con la cita escrita y la ficha, sin salir de la cita', () => {
    const { fixture } = setup();
    const links = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLAnchorElement>('.detail-modal__contact-btn')];

    expect(links.map((l) => l.textContent?.trim())).toEqual([
      expect.stringContaining('Llamar'),
      expect.stringContaining('WhatsApp'),
      expect.stringContaining('Ver ficha'),
    ]);
    expect(links[0].getAttribute('href')).toBe('tel:+59170011122');
    expect(decodeURIComponent(links[1].href)).toContain('Hola Juana, te escribimos de la Clínica Guizada Aliaga por tu cita del');
    expect(links[2].getAttribute('href')).toBe('/dashboard/pacientes/p-1');
  });

  it('un invitado sin teléfono ni ficha no muestra botones de contacto', () => {
    const { fixture } = setup(appointment({ patientId: null, patientPhone: null, guestPhone: null }));

    expect((fixture.nativeElement as HTMLElement).querySelector('.detail-modal__contact')).toBeNull();
  });

  it('una reserva sin ficha no ofrece registrar tratamiento', () => {
    const { fixture } = setup(appointment({ patientId: null }));

    expect(button(fixture, 'Registrar tratamiento')).toBeFalsy();
    expect(button(fixture, 'Cancelar cita')).toBeTruthy();
  });

  it('cancelar pide confirmación, manda el motivo y emite la cita cancelada', async () => {
    const { fixture, appointmentsService } = setup();
    const cancelled = vi.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);

    button(fixture, 'Cancelar cita')!.click();
    fixture.detectChanges();
    expect(appointmentsService.cancelByDoctor).not.toHaveBeenCalled();
    const reason = fixture.nativeElement.querySelector(
      '#detail-modal-reason',
    ) as HTMLTextAreaElement;
    reason.value = '  no puede venir ';
    reason.dispatchEvent(new Event('input'));
    button(fixture, 'Sí, cancelar cita')!.click();
    await fixture.whenStable();

    expect(appointmentsService.cancelByDoctor).toHaveBeenCalledWith('appt-1', 'no puede venir');
    expect(cancelled).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }));
  });

  it('"Volver" deja la cita como estaba', () => {
    const { fixture, appointmentsService } = setup();

    button(fixture, 'Cancelar cita')!.click();
    fixture.detectChanges();
    button(fixture, 'Volver')!.click();
    fixture.detectChanges();

    expect(button(fixture, 'Reprogramar')).toBeTruthy();
    expect(appointmentsService.cancelByDoctor).not.toHaveBeenCalled();
  });

  it('si falla la cancelación lo dice y no emite', async () => {
    const { fixture } = setup(
      appointment(),
      throwError(() => ({ status: 500 })),
    );
    const cancelled = vi.fn();
    fixture.componentInstance.cancelled.subscribe(cancelled);

    button(fixture, 'Cancelar cita')!.click();
    fixture.detectChanges();
    button(fixture, 'Sí, cancelar cita')!.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(cancelled).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('No pudimos cancelar la cita');
  });

  // CLI-208
  describe('"No asistió"', () => {
    it('una cita futura no lo ofrece', () => {
      const { fixture } = setup();

      expect(button(fixture, 'No asistió')).toBeFalsy();
    });

    it('en una cita pasada confirmada lo marca y emite la cita actualizada', async () => {
      const { fixture, appointmentsService } = setup(appointment({ appointmentDatetime: PAST }));
      const changed = vi.fn();
      fixture.componentInstance.attendanceChanged.subscribe(changed);

      button(fixture, 'No asistió')!.click();
      await fixture.whenStable();

      expect(appointmentsService.markNoShow).toHaveBeenCalledWith('appt-1');
      expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: 'no_show' }));
    });

    it('una cita marcada lo avisa y permite deshacerlo', async () => {
      const { fixture, appointmentsService } = setup(
        appointment({ appointmentDatetime: PAST, status: 'no_show' }),
      );
      const changed = vi.fn();
      fixture.componentInstance.attendanceChanged.subscribe(changed);

      expect(fixture.nativeElement.textContent).toContain('El paciente no asistió');
      button(fixture, 'Deshacer')!.click();
      await fixture.whenStable();

      expect(appointmentsService.undoNoShow).toHaveBeenCalledWith('appt-1');
      expect(changed).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }));
    });

    it('si falla lo dice y no emite', async () => {
      const { fixture, appointmentsService } = setup(appointment({ appointmentDatetime: PAST }));
      appointmentsService.markNoShow.mockReturnValue(throwError(() => ({ status: 409 })));
      const changed = vi.fn();
      fixture.componentInstance.attendanceChanged.subscribe(changed);

      button(fixture, 'No asistió')!.click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(changed).not.toHaveBeenCalled();
      expect(fixture.nativeElement.textContent).toContain('No pudimos guardar el cambio');
    });
  });

  describe('cita de alguien sin ficha', () => {
    const guest = appointment({
      patientId: null,
      patientFirstName: null,
      patientLastNamePaternal: null,
      patientPhone: null,
      guestFirstName: 'Lucía',
      guestLastNamePaternal: 'Vargas',
      guestPhone: '+59170012345',
    });
    const flush = async (fixture: ComponentFixture<AppointmentDetailDialogComponent>) => {
      await fixture.whenStable();
      fixture.detectChanges();
    };

    it('lo dice, y la acción principal es registrar su ficha con los datos de la cita', () => {
      const { fixture } = setup(guest);
      const root = fixture.nativeElement as HTMLElement;

      expect(root.textContent).toContain('Todavía no tiene ficha');
      const register = root.querySelector<HTMLAnchorElement>('a.detail-modal__btn--primary')!;
      expect(register.textContent).toContain('Registrar su ficha');
      expect(register.getAttribute('href')).toBe('/dashboard/pacientes/nuevo?cita=appt-1');
      expect(button(fixture, 'Registrar tratamiento')).toBeUndefined();
    });

    it('con ficha no aparece nada de eso', () => {
      const { fixture } = setup();

      expect(fixture.nativeElement.textContent).not.toContain('Todavía no tiene ficha');
      expect(button(fixture, 'Ya tiene ficha')).toBeUndefined();
    });

    it('«Ya tiene ficha» propone al paciente con ese teléfono y une la cita', async () => {
      const { fixture, appointmentsService } = setup(guest);
      const linked = vi.fn();
      fixture.componentInstance.linked.subscribe(linked);

      button(fixture, 'Ya tiene ficha')!.click();
      await flush(fixture);
      expect(fixture.nativeElement.textContent).toContain('Lucía Vargas');
      button(fixture, 'Usar esta ficha')!.click();
      await flush(fixture);

      expect(appointmentsService.linkPatient).toHaveBeenCalledWith('appt-1', 'p-2');
      expect(linked).toHaveBeenCalledWith(expect.objectContaining({ patientId: 'p-2' }));
    });

    it('sin nadie con ese teléfono hay que elegir antes; «Volver» no cambia nada', async () => {
      const { fixture, appointmentsService } = setup({ ...guest, guestPhone: '+59179999999' });

      button(fixture, 'Ya tiene ficha')!.click();
      await flush(fixture);
      expect(button(fixture, 'Usar esta ficha')!.disabled).toBe(true);
      button(fixture, 'Volver')!.click();
      await flush(fixture);

      expect(button(fixture, 'Ya tiene ficha')).toBeDefined();
      expect(appointmentsService.linkPatient).not.toHaveBeenCalled();
    });

    it('si no se puede unir lo dice y no emite', async () => {
      const { fixture, appointmentsService } = setup(guest);
      appointmentsService.linkPatient.mockReturnValue(throwError(() => ({ status: 500 })));
      const linked = vi.fn();
      fixture.componentInstance.linked.subscribe(linked);

      button(fixture, 'Ya tiene ficha')!.click();
      await flush(fixture);
      button(fixture, 'Usar esta ficha')!.click();
      await flush(fixture);

      expect(fixture.nativeElement.textContent).toContain('No pudimos unir la cita a su ficha');
      expect(linked).not.toHaveBeenCalled();
    });

    it('si los pacientes no cargan, se puede reintentar', async () => {
      const { fixture, getAll } = setup(guest);
      getAll.mockReturnValueOnce(throwError(() => new Error('sin red')));

      button(fixture, 'Ya tiene ficha')!.click();
      await flush(fixture);
      expect(fixture.nativeElement.textContent).toContain('No pudimos cargar los pacientes');
      button(fixture, 'Reintentar')!.click();
      await flush(fixture);

      expect(button(fixture, 'Usar esta ficha')!.disabled).toBe(false);
    });
  });
});
