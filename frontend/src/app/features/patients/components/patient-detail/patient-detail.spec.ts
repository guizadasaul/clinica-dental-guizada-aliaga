import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { Title } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { NEVER, Subject, of, throwError, type Observable } from 'rxjs';
import { PatientDetailComponent } from './patient-detail';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { PatientsService } from '../../services/patients.service';
import { PatientPhoneComponent } from '../patient-phone/patient-phone';
import { PatientFinancePanelComponent } from '../../../finances/components/patient-finance-panel/patient-finance-panel';
import { PatientXraysComponent } from '../../../xrays/components/patient-xrays/patient-xrays';
import { TreatmentHistoryComponent } from '../../../treatments/components/treatment-history/treatment-history';
import { ClinicalRecordViewComponent } from '../clinical-record-view/clinical-record-view';
import type { Patient, PatientWithUser } from '../../models/patient.model';
import type { PatientAppointment } from '../../../appointments/models/appointment.model';

@Component({ selector: 'app-patient-finance-panel', standalone: true, template: 'pagos' })
class FinancePanelStub {
  readonly patientId = input.required<string>();
  readonly showHeader = input(false);
  readonly paid = output<void>();
  readonly balanceChange = output<number>();
  readonly startPaying = vi.fn();
}

@Component({ selector: 'app-treatment-history', standalone: true, template: 'historial' })
class HistoryStub {
  readonly patientId = input.required<string>();
  readonly embedded = input(false);
}

@Component({ selector: 'app-clinical-record-view', standalone: true, template: 'historia' })
class ClinicalRecordStub {
  readonly patient = input.required<Patient>();
  readonly embedded = input(false);
}

@Component({
  selector: 'app-patient-xrays',
  standalone: true,
  template: 'radiografías',
  providers: [{ provide: PatientXraysComponent, useExisting: XraysStub }],
})
class XraysStub {
  readonly patientId = input.required<string>();
  readonly openId = input<string>();
  readonly hasUnsavedChanges = vi.fn(() => false);
}

const PATIENT = {
  id: 'patient-1',
  firstName: 'Ana',
  lastNamePaternal: 'Pérez',
  lastNameMaternal: 'Rojas',
  phone: '70011122',
} as Patient;

function record(overrides: Partial<PatientWithUser> = {}): PatientWithUser {
  return {
    userId: 'user-1',
    displayName: 'Ana',
    email: 'ana@correo.com',
    phone: null,
    createdAt: '2026-01-01T00:00:00Z',
    dentalExamsCount: 1,
    hasAccount: true,
    patient: PATIENT,
    ...overrides,
  } as PatientWithUser;
}

function setup(rec = record(), appointments: Observable<{ upcoming: Partial<PatientAppointment>[] }> = of({ upcoming: [] })) {
  const patients = {
    getById: vi.fn((): Observable<PatientWithUser> => of(rec)),
    updatePatient: vi.fn(),
  };
  TestBed.configureTestingModule({
    imports: [PatientDetailComponent],
    providers: [
      provideRouter([]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AppointmentsService, useValue: { getPatientAppointments: vi.fn(() => appointments) } },
      { provide: PatientsService, useValue: patients },
    ],
  });
  TestBed.overrideComponent(PatientDetailComponent, {
    remove: { imports: [PatientXraysComponent, PatientFinancePanelComponent, TreatmentHistoryComponent, ClinicalRecordViewComponent] },
    add: { imports: [XraysStub, FinancePanelStub, HistoryStub, ClinicalRecordStub] },
  });
  const fixture = TestBed.createComponent(PatientDetailComponent);
  fixture.componentRef.setInput('record', rec);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const finance = () => fixture.debugElement.query(By.directive(FinancePanelStub)).componentInstance as FinancePanelStub;
  const actions = () =>
    [...root.querySelectorAll<HTMLElement>('.ficha__action')].map((a) => a.textContent?.replace(/\s+/g, ' ').trim());
  /** El asistente terminó una acción con esta ficha abierta detrás del chat. */
  const assistantDid = (kind: string) => {
    TestBed.inject(ChatActionEvents).notifySettled(kind);
    fixture.detectChanges();
  };
  return { fixture, root, finance, actions, patients, assistantDid };
}

describe('PatientDetailComponent (la ficha)', () => {
  it('arriba: su nombre, cómo contactarlo, y la pestaña dice de quién es', () => {
    const { root } = setup();

    expect(root.querySelector('h1')?.textContent).toContain('Ana Pérez Rojas');
    expect(root.querySelector('app-patient-phone')?.textContent).toContain('70011122');
    expect(root.querySelector('.ficha__email')?.textContent).toBe('ana@correo.com');
    const [call, whatsapp] = [...root.querySelectorAll<HTMLAnchorElement>('.ficha__pill')];
    expect(call.getAttribute('href')).toBe('tel:+59170011122');
    expect(decodeURIComponent(whatsapp.href)).toContain('Hola Ana, te escribimos de la Clínica Guizada Aliaga.');
    expect(TestBed.inject(Title).getTitle()).toBe('Ana Pérez Rojas · Clínica Guizada Aliaga');
  });

  it('sin teléfono lo dice y no ofrece llamar', () => {
    const { root } = setup(record({ patient: { ...PATIENT, phone: null } }));

    expect(root.textContent).toContain('Sin teléfono registrado');
    expect(root.querySelector('.ficha__pill')).toBeNull();
  });

  it('un niño sin teléfono: se llama y se escribe a su contacto de emergencia', () => {
    const { root } = setup(
      record({
        patient: {
          ...PATIENT,
          phone: null,
          emergencyContactFirstName: 'Rosa',
          emergencyContactLastName: 'Rojas',
          emergencyContactRelationship: 'Mamá',
          emergencyContactPhone: '+59170022233',
        },
      }),
    );

    expect(root.querySelector('.ficha__contact')?.textContent).toContain(
      'Contacto de emergencia: Rosa Rojas (Mamá), +591 70022233',
    );
    const [call, whatsapp] = [...root.querySelectorAll<HTMLAnchorElement>('.ficha__pill')];
    expect(call.getAttribute('href')).toBe('tel:+59170022233');
    expect(decodeURIComponent(whatsapp.href)).toContain(
      'Hola Rosa, te escribimos de la Clínica Guizada Aliaga por Ana.',
    );
  });

  it('al corregir el teléfono, la ficha lo toma sin volver a pedirse', () => {
    const { fixture, root } = setup(record({ patient: { ...PATIENT, phoneShared: true } }));
    const phone = fixture.debugElement.query(By.directive(PatientPhoneComponent)).componentInstance as PatientPhoneComponent;
    expect(phone.shared()).toBe(true);

    phone.saved.emit({ ...PATIENT, phone: '+59170099887', phoneShared: false });
    fixture.detectChanges();

    expect(phone.shared()).toBe(false);
    expect(root.querySelector('.ficha__pill')?.getAttribute('href')).toBe('tel:+59170099887');
    // La historia clínica, a la vista más abajo, dice el mismo número.
    const clinical = fixture.debugElement.query(By.directive(ClinicalRecordStub)).componentInstance as ClinicalRecordStub;
    expect(clinical.patient().phone).toBe('+59170099887');
  });

  describe('próxima cita', () => {
    it('la más cercana, con día, hora y doctor', () => {
      const { root } = setup(record(), of({ upcoming: [{ appointmentDatetime: '2027-01-05T14:00:00.000Z', doctorName: 'Dra. Lucía' }] }));

      expect(root.querySelector('.ficha__fact dd')?.textContent?.trim()).toBe('Martes, 5 de enero, 10:00 con Dra. Lucía');
    });

    it('sin cita, mientras busca, o si falla, lo dice', () => {
      expect(setup().root.querySelector('.ficha__fact dd')?.textContent?.trim()).toBe('Sin cita agendada');
      TestBed.resetTestingModule();
      expect(setup(record(), NEVER).root.querySelector('.ficha__fact dd')?.textContent?.trim()).toBe('Buscando...');
      TestBed.resetTestingModule();
      expect(setup(record(), throwError(() => new Error('500'))).root.querySelector('.ficha__fact dd')?.textContent?.trim()).toBe(
        'No se pudo consultar',
      );
    });
  });

  describe('acciones', () => {
    it('con diagnóstico: registrar tratamiento primero, después agendar y presupuesto', () => {
      const { root, actions } = setup();

      expect(actions()).toEqual(['healing Registrar tratamiento', 'event Agendar cita', 'receipt_long Presupuesto']);
      const links = [...root.querySelectorAll<HTMLAnchorElement>('a.ficha__action')].map((a) => a.getAttribute('href'));
      expect(links).toEqual([
        '/dashboard/pacientes/patient-1/tratamiento',
        '/dashboard/agenda?agendar=patient-1',
        '/dashboard/pacientes/patient-1/presupuesto',
      ]);
    });

    it('sin diagnóstico: la acción es registrarlo, y explica por qué no hay tratamiento ni presupuesto', () => {
      const { root, actions } = setup(record({ dentalExamsCount: 0 }));

      expect(actions()).toEqual(['dentistry Registrar diagnóstico', 'event Agendar cita']);
      expect(root.querySelector<HTMLAnchorElement>('.ficha__action--primary')?.getAttribute('href')).toBe(
        '/dashboard/pacientes/patient-1/diagnostico?modo=registrar',
      );
      expect(root.querySelector('.ficha__notice')?.textContent).toContain('Todavía no tiene diagnóstico');
    });

    it('si debe, aparece "Cobrar": abre el registro de pago y baja a Pagos', () => {
      const { fixture, root, finance, actions } = setup();
      const scroll = vi.fn();
      (root.querySelector('#pagos') as HTMLElement).scrollIntoView = scroll;

      finance().balanceChange.emit(350);
      fixture.detectChanges();
      expect(root.querySelector('.ficha__fact--owed dd')?.textContent?.trim()).toBe('Debe Bs. 350.00');
      expect(actions()).toContain('payments Cobrar');

      [...root.querySelectorAll<HTMLButtonElement>('button.ficha__action')][0].click();

      expect(finance().startPaying).toHaveBeenCalled();
      expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' });
    });

    it('al día, sin "Cobrar"', () => {
      const { fixture, root, finance, actions } = setup();

      finance().balanceChange.emit(0);
      fixture.detectChanges();

      expect(root.querySelectorAll('.ficha__fact dd')[1]?.textContent?.trim()).toBe('Al día');
      expect(actions()).not.toContain('payments Cobrar');
    });
  });

  it('sin cuenta ofrece enviar el registro; con cuenta, enviarlo de nuevo', () => {
    const sin = setup(record({ hasAccount: false }));
    expect(sin.root.querySelector<HTMLAnchorElement>('a[href="/dashboard/pacientes/patient-1/registro"]')?.textContent).toContain(
      'Enviar registro',
    );
    TestBed.resetTestingModule();

    const con = setup().root;
    expect(con.textContent).toContain('Si nunca pudo entrar');
    expect(con.querySelector('a[href="/dashboard/pacientes/patient-1/registro"]')?.textContent).toContain(
      'Enviar registro de nuevo',
    );
  });

  it('los pagos, el historial y la historia clínica son de este paciente', () => {
    const { fixture } = setup();

    expect((fixture.debugElement.query(By.directive(HistoryStub)).componentInstance as HistoryStub).embedded()).toBe(true);
    const clinical = fixture.debugElement.query(By.directive(ClinicalRecordStub)).componentInstance as ClinicalRecordStub;
    expect(clinical.patient()).toBe(PATIENT);
  });

  it('la historia clínica es lo primero y está a la vista, sin nada que abrir', () => {
    const { root } = setup();

    expect(root.querySelector('details')).toBeNull();
    const sections = [...root.querySelectorAll('.ficha__section')];
    expect(sections[0].querySelector('h2')?.textContent).toBe('Historia clínica');
    // Cambiar el diagnóstico está junto al examen que cambia.
    expect([...sections[0].querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard/pacientes/patient-1/diagnostico?modo=nuevo',
      '/dashboard/pacientes/patient-1/diagnostico?modo=corregir',
    ]);
  });

  it('las radiografías: la abierta sale de la URL, y salir con una sin guardar avisa', () => {
    const { fixture } = setup();
    const xrays = fixture.debugElement.query(By.directive(XraysStub)).componentInstance as XraysStub;
    expect(xrays.patientId()).toBe('patient-1');
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

    // Al cambiar la URL, el router pone el título de la ruta: vuelve el nombre.
    TestBed.inject(Title).setTitle('Ficha del paciente');
    fixture.componentRef.setInput('radiografia', 'x1');
    fixture.detectChanges();
    expect(xrays.openId()).toBe('x1');
    expect(TestBed.inject(Title).getTitle()).toContain('Ana Pérez Rojas');

    xrays.hasUnsavedChanges.mockReturnValue(true);
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
  });

  describe('cuando el asistente cambia algo de este paciente', () => {
    it('cambió su teléfono y su correo: la ficha los vuelve a leer y los botones de arriba usan los nuevos', () => {
      const { root, patients, assistantDid } = setup();
      patients.getById.mockReturnValue(
        of(record({ email: 'ana.nueva@correo.com', patient: { ...PATIENT, phone: '76543210' } })),
      );

      assistantDid('patient_contact_update');

      expect(patients.getById).toHaveBeenCalledWith('patient-1');
      expect(root.querySelector('app-patient-phone')?.textContent).toContain('76543210');
      expect(root.querySelector('.ficha__email')?.textContent).toBe('ana.nueva@correo.com');
      expect(root.querySelector<HTMLAnchorElement>('.ficha__pill')?.getAttribute('href')).toBe(
        'tel:+59176543210',
      );
    });

    it('le guardó el primer diagnóstico: ya se puede registrar un tratamiento', () => {
      const { root, patients, assistantDid } = setup(record({ dentalExamsCount: 0 }));
      const treatmentLink = () => root.querySelector('a[href$="/patient-1/tratamiento"]');
      expect(treatmentLink()).toBeNull();
      patients.getById.mockReturnValue(of(record({ dentalExamsCount: 1 })));

      assistantDid('diagnosis_update');

      expect(treatmentLink()).not.toBeNull();
    });

    it.each(['appointment_create', 'medical_history_update', 'patient_invite_send', 'treatment_record'])(
      '%s no cambia nada de arriba: no la vuelve a pedir',
      (kind) => {
        const { patients, assistantDid } = setup();

        assistantDid(kind);

        expect(patients.getById).not.toHaveBeenCalled();
      },
    );

    it('si la relectura falla, la ficha queda como estaba', () => {
      const { root, patients, assistantDid } = setup();
      patients.getById.mockReturnValue(throwError(() => new Error('500')));

      assistantDid('patient_contact_update');

      expect(root.querySelector('app-patient-phone')?.textContent).toContain('70011122');
      expect(root.querySelector('h1')?.textContent).toContain('Ana Pérez Rojas');
    });

    it('una respuesta que llega tarde, de otro paciente, no pisa la ficha que se abrió después', () => {
      const { fixture, root, patients, assistantDid } = setup();
      const slow = new Subject<PatientWithUser>();
      patients.getById.mockReturnValue(slow);
      assistantDid('patient_contact_update');

      // El doctor pasó a la ficha de otro paciente antes de que respondiera.
      const other = { ...PATIENT, id: 'patient-2', firstName: 'Luis', phone: '71111111' } as Patient;
      fixture.componentRef.setInput('record', record({ patient: other }));
      fixture.detectChanges();
      slow.next(record({ patient: { ...PATIENT, phone: '76543210' } }));
      fixture.detectChanges();

      expect(root.querySelector('h1')?.textContent).toContain('Luis');
      expect(root.querySelector('app-patient-phone')?.textContent).toContain('71111111');
      expect(root.querySelector('app-patient-phone')?.textContent).not.toContain('76543210');
    });

    it('al abrir la ficha de otro paciente manda la de la ruta, no la que se había vuelto a leer', () => {
      const { fixture, root, patients, assistantDid } = setup();
      patients.getById.mockReturnValue(of(record({ patient: { ...PATIENT, phone: '76543210' } })));
      assistantDid('patient_contact_update');
      expect(root.querySelector('app-patient-phone')?.textContent).toContain('76543210');

      const other = { ...PATIENT, id: 'patient-2', firstName: 'Luis', phone: '71111111' } as Patient;
      fixture.componentRef.setInput('record', record({ patient: other }));
      fixture.detectChanges();

      expect(root.querySelector('app-patient-phone')?.textContent).toContain('71111111');
    });
  });

  it('"Volver a la lista" vuelve a Pacientes', () => {
    const { root } = setup();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

    root.querySelector<HTMLButtonElement>('.page-header__back')!.click();

    expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes']);
  });
});
