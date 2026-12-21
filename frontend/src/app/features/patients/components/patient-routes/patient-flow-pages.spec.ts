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
  readonly wizardComplete = output<string | null>();
  readonly cancelled = output<void>();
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

function mount<T, S>(page: Type<T>, real: Type<unknown>, stub: Type<S>, inputs: Record<string, unknown> = { record: RECORD }) {
  TestBed.configureTestingModule({ imports: [page], providers: [provideRouter([])] });
  TestBed.overrideComponent(page, { remove: { imports: [real] }, add: { imports: [stub] } });
  const fixture = TestBed.createComponent(page);
  for (const [key, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(key, value);
  }
  fixture.detectChanges();
  const child = fixture.debugElement.query(By.directive(stub)).componentInstance as S;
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

    it('avisa de cambios sin guardar después de escribir; al terminar ya no', () => {
      const { fixture, child, navigate } = mount(PatientDiagnosisPageComponent, PatientWizardComponent, WizardStub);
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

      (fixture.nativeElement as HTMLElement).querySelector('input')!.dispatchEvent(new Event('input', { bubbles: true }));
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

      child.wizardComplete.emit('patient-1');
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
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

    it('avisa de cambios sin guardar después de escribir', () => {
      const { fixture } = mount(NewPatientPageComponent, PatientWizardComponent, WizardStub, {});

      (fixture.nativeElement as HTMLElement).querySelector('input')!.dispatchEvent(new Event('change', { bubbles: true }));

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    });
  });
});
