import { Component, input, output, type Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import {
  NewPatientPageComponent,
  PatientDiagnosisPageComponent,
  PatientInvitePageComponent,
  PatientQuotePageComponent,
  PatientTreatmentPageComponent,
} from './patient-flow-pages';
import { RegisterTreatmentComponent } from '../../../treatments/components/register-treatment/register-treatment';
import { QuoteBuilderComponent } from '../../../quotes/components/quote-builder/quote-builder';
import { PatientWizardComponent } from '../patient-wizard/patient-wizard';
import { PatientInvitePanelComponent } from '../patient-invite-panel/patient-invite-panel';
import { of, throwError } from 'rxjs';
import { UNSAVED_CHANGES_MESSAGE } from '../../../../core/guards/unsaved-changes.guard';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { PatientsService } from '../../services/patients.service';
import { ToastService } from '../../../../shared/services/toast.service';
import type { Patient, PatientWithUser } from '../../models/patient.model';
import type { DentalExamMode } from '../patient-wizard/steps/step-odontogram/step-odontogram';
import type { InviteChannel } from '../../../patient-invites/services/patient-invites.service';

@Component({ selector: 'app-register-treatment', standalone: true, template: '<input />' })
class RegisterTreatmentStub {
  readonly patientId = input.required<string>();
  readonly backLabel = input('');
  readonly patientName = input<string | null>(null);
  readonly done = output<void>();
  readonly cancelled = output<void>();
}

@Component({ selector: 'app-quote-builder', standalone: true, template: '' })
class QuoteBuilderStub {
  readonly patientId = input.required<string>();
  readonly patientName = input<string | null>(null);
  readonly backLabel = input('');
  readonly closed = output<void>();
}

@Component({ selector: 'app-patient-wizard', standalone: true, template: '<input />' })
class WizardStub {
  readonly userId = input('');
  readonly existingPatientId = input<string | null>(null);
  readonly existingPatient = input<Patient | null>(null);
  readonly startStep = input(4);
  readonly resume = input(false);
  readonly examMode = input<DentalExamMode>('correct');
  readonly backLabel = input('');
  readonly finishLabel = input('');
  readonly patientName = input<string | null>(null);
  readonly prefill = input<unknown>(null);
  readonly patientCreated = output<string>();
  readonly wizardComplete = output<string | null>();
  readonly cancelled = output<void>();
  readonly hasUnsavedChanges = vi.fn(() => false);
  readonly unsavedChangesMessage = vi.fn(() => 'Solo se pierde «Higiene bucal».');
}

@Component({ selector: 'app-patient-invite-panel', standalone: true, template: '' })
class InviteStub {
  readonly patientId = input.required<string>();
  readonly initialFirstName = input('');
  readonly initialLastNamePaternal = input('');
  readonly initialPhone = input<string | null>(null);
  readonly initialEmail = input<string | null>(null);
  readonly backLabel = input('');
  readonly sent = output<InviteChannel>();
  readonly cancelled = output<void>();
}

const PATIENT = {
  id: 'patient-1',
  firstName: 'Ana',
  lastNamePaternal: 'Pérez',
  lastNameMaternal: null,
  phone: '+59170000000',
} as Patient;
const RECORD = { userId: 'user-1', email: 'ana@correo.com', phone: null, patient: PATIENT } as unknown as PatientWithUser;

const appointments = { getOwn: vi.fn(), linkPatient: vi.fn() };
const patients = { getAll: vi.fn() };

function mount<T, S>(page: Type<T>, real: Type<unknown>, stub: Type<S>, inputs: Record<string, unknown> = { record: RECORD }) {
  TestBed.configureTestingModule({
    imports: [page],
    providers: [
      provideRouter([]),
      { provide: AppointmentsService, useValue: appointments },
      { provide: PatientsService, useValue: patients },
    ],
  });
  TestBed.overrideComponent(page, { remove: { imports: [real] }, add: { imports: [stub] } });
  const fixture = TestBed.createComponent(page);
  for (const [key, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(key, value);
  }
  fixture.detectChanges();
  const child = fixture.debugElement.query(By.directive(stub))?.componentInstance as S;
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  return { fixture, child, navigate };
}

describe('pantallas de un paciente', () => {
  it('registrar tratamiento: con el nombre del paciente, y al terminar o cancelar vuelve a su ficha', () => {
    const { child, navigate } = mount(PatientTreatmentPageComponent, RegisterTreatmentComponent, RegisterTreatmentStub);

    expect(child.patientId()).toBe('patient-1');
    expect(child.patientName()).toBe('Ana Pérez');
    expect(child.backLabel()).toBe('Volver a la ficha');
    child.done.emit();
    child.cancelled.emit();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-1']);
  });

  it('presupuesto: con el nombre, y cerrar vuelve a la ficha', () => {
    const { child, navigate } = mount(PatientQuotePageComponent, QuoteBuilderComponent, QuoteBuilderStub);

    expect(child.patientName()).toBe('Ana Pérez');
    child.closed.emit();
    expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-1']);
  });

  describe('diagnóstico', () => {
    it('"registrar" retoma la ficha desde el paso 1, con sus datos', () => {
      const { child } = mount(PatientDiagnosisPageComponent, PatientWizardComponent, WizardStub, {
        record: RECORD,
        modo: 'registrar',
      });

      expect(child.startStep()).toBe(1);
      expect(child.resume()).toBe(true);
      expect(child.existingPatient()).toBe(PATIENT);
      expect(child.examMode()).toBe('correct');
    });

    it('"nuevo" va al examen dental en blanco; sin modo, corrige el vigente', () => {
      const nuevo = mount(PatientDiagnosisPageComponent, PatientWizardComponent, WizardStub, { record: RECORD, modo: 'nuevo' });
      expect(nuevo.child.startStep()).toBe(4);
      expect(nuevo.child.examMode()).toBe('new');
      expect(nuevo.child.existingPatient()).toBeNull();
      TestBed.resetTestingModule();

      const corregir = mount(PatientDiagnosisPageComponent, PatientWizardComponent, WizardStub, { record: RECORD, modo: 'x' });
      expect(corregir.child.examMode()).toBe('correct');
    });

    it('si falta guardar algo, y qué, lo dice el asistente; al terminar vuelve a la ficha', () => {
      const { fixture, child, navigate } = mount(PatientDiagnosisPageComponent, PatientWizardComponent, WizardStub);
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

      child.hasUnsavedChanges.mockReturnValue(true);
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
      expect(fixture.componentInstance.unsavedChangesMessage()).toBe('Solo se pierde «Higiene bucal».');

      child.wizardComplete.emit('patient-1');
      expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-1']);
    });
  });

  it('cuenta en la web: precarga sus datos y, al enviar, avisa y vuelve a la ficha', () => {
    const { child, navigate } = mount(PatientInvitePageComponent, PatientInvitePanelComponent, InviteStub);
    const show = vi.spyOn(TestBed.inject(ToastService), 'show');

    expect(child.initialFirstName()).toBe('Ana');
    expect(child.initialPhone()).toBe('+59170000000');
    expect(child.initialEmail()).toBe('ana@correo.com');
    child.sent.emit('whatsapp');

    expect(show).toHaveBeenCalledWith('Mensaje de WhatsApp listo para enviar.');
    expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-1']);
  });

  describe('paciente nuevo', () => {
    it('con ?usuario= completa la ficha de esa cuenta; al terminar abre su ficha', () => {
      const { child, navigate } = mount(NewPatientPageComponent, PatientWizardComponent, WizardStub, { usuario: 'user-9' });

      expect(child.userId()).toBe('user-9');
      expect(child.finishLabel()).toBe('Ver su ficha');
      child.wizardComplete.emit('patient-9');
      expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'patient-9']);
    });

    it('sin id al terminar, o al cancelar, vuelve a la lista', () => {
      const { child, navigate } = mount(NewPatientPageComponent, PatientWizardComponent, WizardStub, {});

      expect(child.userId()).toBe('');
      child.wizardComplete.emit(null);
      child.cancelled.emit();
      expect(navigate.mock.calls).toEqual([[['/dashboard/pacientes']], [['/dashboard/pacientes']]]);
    });

    it('si falta guardar algo, y qué, lo dice el asistente', () => {
      const { fixture, child } = mount(NewPatientPageComponent, PatientWizardComponent, WizardStub, {});
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

      child.hasUnsavedChanges.mockReturnValue(true);

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
      expect(fixture.componentInstance.unsavedChangesMessage()).toBe('Solo se pierde «Higiene bucal».');
    });

    describe('con ?cita=, alguien a quien ya se le dio hora', () => {
      const GUEST = {
        id: 'cita-1',
        appointmentDatetime: '2026-10-06T00:30:00.000Z',
        patientId: null,
        guestFirstName: 'Lucía',
        guestLastNamePaternal: 'Vargas',
        guestPhone: '+59170012345',
      };
      const IN_AGENDA = [['/dashboard/agenda'], { queryParams: { dia: '2026-10-05', cita: 'cita-1' } }];
      /** Con la cita ya cargada (o fallida). */
      async function open() {
        const page = mount(NewPatientPageComponent, PatientWizardComponent, WizardStub, { cita: 'cita-1' });
        await page.fixture.whenStable();
        page.fixture.detectChanges();
        const wizard = () => page.fixture.debugElement.query(By.directive(WizardStub))?.componentInstance as WizardStub;
        return { ...page, wizard, child: wizard() };
      }

      beforeEach(() => {
        appointments.getOwn.mockReset().mockReturnValue(of(GUEST));
        appointments.linkPatient.mockReset().mockReturnValue(of(GUEST));
        patients.getAll.mockReset().mockReturnValue(of([RECORD]));
      });

      it('empieza con lo anotado; la cita se une apenas existe la ficha, y al final vuelve a ella', async () => {
        const { child, navigate } = await open();

        expect(child.prefill()).toEqual({
          firstName: 'Lucía',
          lastNamePaternal: 'Vargas',
          phone: '+59170012345',
          emergencyContactPhone: '',
        });
        child.patientCreated.emit('p-nueva');
        expect(appointments.linkPatient).toHaveBeenCalledWith('cita-1', 'p-nueva');
        expect(navigate).not.toHaveBeenCalled();

        child.wizardComplete.emit('p-nueva');
        // El día de la cita es el de Bolivia, no el de UTC.
        expect(navigate.mock.calls).toEqual([IN_AGENDA]);
      });

      it('si el teléfono ya es de otro paciente, va como contacto de emergencia', async () => {
        appointments.getOwn.mockReturnValue(of({ ...GUEST, guestPhone: '+59170000000' }));

        expect((await open()).child.prefill()).toMatchObject({ phone: '', emergencyContactPhone: '+59170000000' });
      });

      it('sin la lista de pacientes igual se puede registrar', async () => {
        patients.getAll.mockReturnValue(throwError(() => new Error('sin red')));

        expect((await open()).child.prefill()).toMatchObject({ phone: '+59170012345' });
      });

      it('si la cita ya tiene ficha, la abre en vez de crear otra', async () => {
        appointments.getOwn.mockReturnValue(of({ ...GUEST, patientId: 'p-ya' }));
        const { child, navigate } = await open();

        expect(child).toBeUndefined();
        expect(navigate).toHaveBeenCalledWith(['/dashboard/pacientes', 'p-ya'], { replaceUrl: true });
      });

      it('si la cita no carga no deja registrar a ciegas: se reintenta', async () => {
        appointments.getOwn.mockReturnValueOnce(throwError(() => new Error('sin red')));
        const { fixture, child, wizard } = await open();
        const root = fixture.nativeElement as HTMLElement;
        expect(child).toBeUndefined();
        expect(root.textContent).toContain('No pudimos cargar la cita');
        // Sin formulario a la vista no hay nada que perder.
        expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
        expect(fixture.componentInstance.unsavedChangesMessage()).toBe(UNSAVED_CHANGES_MESSAGE);

        root.querySelector<HTMLButtonElement>('.new-patient__retry')!.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(wizard().prefill()).toMatchObject({ firstName: 'Lucía' });
      });

      it('si la cita no se pudo unir, avisa cómo hacerlo; volver sin terminar lleva a la cita', async () => {
        appointments.linkPatient.mockReturnValue(throwError(() => new Error('sin red')));
        const { fixture, child, navigate } = await open();
        const show = vi.spyOn(TestBed.inject(ToastService), 'show');

        child.patientCreated.emit('p-nueva');
        await fixture.whenStable();

        expect(show).toHaveBeenCalledWith(expect.stringContaining('«Ya tiene ficha»'));
        child.cancelled.emit();
        expect(navigate.mock.calls).toEqual([IN_AGENDA]);
      });
    });
  });
});
