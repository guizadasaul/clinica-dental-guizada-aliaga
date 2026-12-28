import { Component, input, output, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { NEVER, of, throwError } from 'rxjs';
import { PatientWizardComponent } from './patient-wizard';
import { PatientsService } from '../../services/patients.service';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { DiagnosesService } from '../../../diagnoses/services/diagnoses.service';
import { MedicalConditionsService } from '../../../medical-conditions/services/medical-conditions.service';
import { PageHeaderComponent } from '../../../../shared/ui/page-header/page-header';
import { UNSAVED_CHANGES_MESSAGE } from '../../../../core/guards/unsaved-changes.guard';

// Cada paso tiene su propio spec; acá se prueba el recorrido del wizard.
@Component({ selector: 'app-step-patient-data', standalone: true, template: '<input class="s1" />' })
class Step1Stub {
  readonly loading = input(false);
  readonly existingPatient = input<unknown>(null);
  readonly prefill = input<unknown>(null);
  readonly fieldOptions = input<unknown>(null);
  readonly submitStep = output<unknown>();
  readonly edited = output<void>();
}
@Component({ selector: 'app-step-medical-history', standalone: true, template: '<input class="s2" />' })
class Step2Stub {
  readonly loading = input(false);
  readonly catalog = input<unknown[]>([]);
  readonly initial = input<unknown>(null);
  readonly submitStep = output<unknown>();
  readonly edited = output<void>();
  readonly back = output<void>();
}
@Component({ selector: 'app-step-oral-hygiene', standalone: true, template: '<input class="s3" />' })
class Step3Stub {
  readonly loading = input(false);
  readonly initialHygiene = input<unknown>(null);
  readonly initialClinicalExam = input<unknown>(null);
  readonly submitStep = output<unknown>();
  readonly back = output<void>();
}
@Component({ selector: 'app-step-odontogram', standalone: true, template: 'paso 4' })
class Step4Stub {
  readonly loading = input(false);
  readonly mode = input('correct');
  readonly catalog = input<unknown[]>([]);
  readonly currentExam = input<unknown>(null);
  readonly versions = input<unknown[]>([]);
  readonly patientId = input<string | null>(null);
  readonly frequentDiagnosisCodes = input<string[]>([]);
  readonly submitStep = output<unknown>();
  readonly closeWithoutChanges = output<void>();
  readonly back = output<void>();
  readonly pending = signal(false);
  hasUnsavedChanges(): boolean {
    return this.pending();
  }
}

function httpError(message: unknown) {
  return throwError(() => ({ error: { message } }));
}

function setup(inputs: Record<string, unknown> = {}) {
  const patients = {
    createPatient: vi.fn().mockReturnValue(of({ id: 'patient-new' })),
    getFieldOptions: vi.fn().mockReturnValue(of({ birthPlaces: ['Cochabamba'], zonas: [], ciudades: [] })),
    updatePatient: vi.fn().mockReturnValue(of({ id: 'patient-1' })),
    createMedicalHistory: vi.fn().mockReturnValue(of({})),
    createHygieneHabits: vi.fn().mockReturnValue(of({})),
    createClinicalExam: vi.fn().mockReturnValue(of({})),
    createDentalExam: vi.fn().mockReturnValue(of({})),
    getCurrentDentalExam: vi.fn().mockReturnValue(of({ id: 'exam-1' })),
    getDentalExamVersions: vi.fn().mockReturnValue(of([{ id: 'exam-1' }])),
    getMedicalHistory: vi.fn().mockReturnValue(of(null)),
    getHygieneHabits: vi.fn().mockReturnValue(of(null)),
    getLatestClinicalExam: vi.fn().mockReturnValue(of(null)),
  };
  const diagnoses = {
    getCatalog: vi.fn().mockReturnValue(of([{ id: 'cat-1' }])),
    getFrequentCodes: vi.fn().mockReturnValue(of(['caries'])),
  };
  const conditions = { getCatalog: vi.fn().mockReturnValue(of([{ id: 'cond-1' }])) };
  TestBed.configureTestingModule({
    imports: [PatientWizardComponent],
    providers: [
      { provide: PatientsService, useValue: patients },
      { provide: DiagnosesService, useValue: diagnoses },
      { provide: MedicalConditionsService, useValue: conditions },
    ],
  });
  TestBed.overrideComponent(PatientWizardComponent, {
    set: { imports: [PageHeaderComponent, Step1Stub, Step2Stub, Step3Stub, Step4Stub] },
  });
  const fixture = TestBed.createComponent(PatientWizardComponent);
  for (const [name, value] of Object.entries(inputs)) {
    fixture.componentRef.setInput(name, value);
  }
  const events = { complete: 0, cancelled: 0, completedId: undefined as string | null | undefined };
  fixture.componentInstance.wizardComplete.subscribe((id) => {
    events.complete++;
    events.completedId = id;
  });
  fixture.componentInstance.cancelled.subscribe(() => events.cancelled++);
  return { fixture, patients, diagnoses, conditions, events };
}

/** Las cargas encadenan varios await (Promise.all de firstValueFrom): hay que dejarlas terminar. */
async function settle(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
}

function step<T>(
  fixture: ReturnType<typeof setup>['fixture'],
  type: new (...args: never[]) => T,
): T {
  return fixture.debugElement.query(By.directive(type)).componentInstance as T;
}

/** Envía el paso 1 de un paciente nuevo: queda en el paso 2, sin nada guardado. */
async function advanceToStep2(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  step(fixture, Step1Stub).submitStep.emit({ firstName: 'Ana' });
  await settle(fixture);
}

/** Envía también el paso 2: ahí se crea la ficha y, si nada falla, queda en el paso 3. */
async function advanceToStep3(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  await advanceToStep2(fixture);
  step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
  await settle(fixture);
}

/** Escribir en un campo del paso `n` (los eventos suben desde el campo). */
function typeIn(fixture: ReturnType<typeof setup>['fixture'], n: 1 | 2 | 3): void {
  (fixture.nativeElement as HTMLElement)
    .querySelector(`.s${n}`)!
    .dispatchEvent(new Event('input', { bubbles: true }));
}

const HYGIENE = { hygieneHabits: { a: 1 }, clinicalExam: { b: 2 } };

function text(fixture: ReturnType<typeof setup>['fixture']): string {
  return (fixture.nativeElement as HTMLElement).textContent ?? '';
}

describe('PatientWizardComponent', () => {
  it('carga las sugerencias de lugar, zona y ciudad y se las pasa al paso 1 (CLI-178)', async () => {
    const { fixture, patients } = setup({});
    await settle(fixture);

    expect(patients.getFieldOptions).toHaveBeenCalled();
    expect(step(fixture, Step1Stub).fieldOptions()).toEqual({ birthPlaces: ['Cochabamba'], zonas: [], ciudades: [] });
  });

  describe('paciente nuevo sin reserva previa (CLI-171)', () => {
    it('sin userId crea la ficha sin mandar ningún userId (el backend crea la persona)', async () => {
      const { fixture, patients } = setup({});
      await settle(fixture);

      await advanceToStep3(fixture);

      expect(patients.createPatient).toHaveBeenCalledWith({ firstName: 'Ana' });
      expect(text(fixture)).toContain('Paso 3 de 4');
    });

    it('si el backend dice que ya existe (409), muestra el motivo y vuelve al paso 1 para corregirlo', async () => {
      const { fixture, patients } = setup({});
      patients.createPatient.mockReturnValue(
        throwError(() => ({ status: 409, error: { message: 'Ya existe Beto Bravo con ese documento' } })),
      );
      await settle(fixture);

      await advanceToStep3(fixture);

      // En el encabezado fijo: a la vista aunque el doctor esté al pie del formulario.
      expect((fixture.nativeElement as HTMLElement).querySelector('.wizard__header')!.textContent).toContain(
        'Ya existe Beto Bravo con ese documento',
      );
      expect(text(fixture)).toContain('Paso 1 de 4');
      expect(patients.createMedicalHistory).not.toHaveBeenCalled();
    });
  });

  // CLI-182: antes de eso, cerrar el asistente no deja nada creado.
  describe('el paciente nuevo se crea al llegar al paso 3', () => {
    it('el paso 1 no crea nada: cerrar el asistente en el paso 2 no deja ningún paciente', async () => {
      const { fixture, patients, events } = setup({});
      await settle(fixture);

      await advanceToStep2(fixture);
      (fixture.componentInstance as unknown as { onCancel(): void }).onCancel();

      expect(text(fixture)).toContain('Paso 2 de 4');
      expect(patients.createPatient).not.toHaveBeenCalled();
      expect(patients.createMedicalHistory).not.toHaveBeenCalled();
      expect(events.cancelled).toBe(1);
    });

    it('al llegar al paso 3 ya están el paciente y sus antecedentes, en ese orden, y lo avisa', async () => {
      const { fixture, patients } = setup({});
      const calls: string[] = [];
      patients.createPatient.mockImplementation(() => {
        calls.push('paciente');
        return of({ id: 'patient-new' });
      });
      patients.createMedicalHistory.mockImplementation(() => {
        calls.push('antecedentes');
        return of({});
      });
      const created = vi.fn();
      fixture.componentInstance.patientCreated.subscribe(created);
      await settle(fixture);

      await advanceToStep3(fixture);

      expect(text(fixture)).toContain('Paso 3 de 4');
      expect(calls).toEqual(['paciente', 'antecedentes']);
      expect(patients.createMedicalHistory).toHaveBeenCalledWith('patient-new', { conditions: [] });
      expect(patients.createHygieneHabits).not.toHaveBeenCalled();
      expect(created.mock.calls).toEqual([['patient-new']]);
    });

    it('si fallan los antecedentes tras crear al paciente, reintentar no lo duplica', async () => {
      const { fixture, patients } = setup({});
      patients.createMedicalHistory.mockReturnValueOnce(httpError('Condición desconocida'));
      const created = vi.fn();
      fixture.componentInstance.patientCreated.subscribe(created);
      await settle(fixture);

      await advanceToStep3(fixture);
      expect(text(fixture)).toContain('Condición desconocida');
      expect(text(fixture)).toContain('Paso 2 de 4');

      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);

      expect(patients.createPatient).toHaveBeenCalledTimes(1);
      expect(patients.createMedicalHistory).toHaveBeenCalledTimes(2);
      expect(created).toHaveBeenCalledTimes(1);
      expect(text(fixture)).toContain('Paso 3 de 4');
    });

    it('si falla la higiene, reintentar no duplica al paciente ni sus antecedentes', async () => {
      const { fixture, patients } = setup({});
      patients.createHygieneHabits.mockReturnValueOnce(throwError(() => new Error('500')));
      await settle(fixture);

      await advanceToStep3(fixture);
      step(fixture, Step3Stub).submitStep.emit(HYGIENE);
      await settle(fixture);
      expect(text(fixture)).toContain('Error al guardar la higiene bucal');
      expect(text(fixture)).toContain('Paso 3 de 4');

      step(fixture, Step3Stub).submitStep.emit(HYGIENE);
      await settle(fixture);

      expect(patients.createPatient).toHaveBeenCalledTimes(1);
      expect(patients.createMedicalHistory).toHaveBeenCalledTimes(1);
      expect(text(fixture)).toContain('Paso 4 de 4');
    });

    it('un error de red al crear se queda en el paso 2 para reintentar', async () => {
      const { fixture, patients } = setup({});
      patients.createPatient.mockReturnValueOnce(throwError(() => ({ status: 0 })));
      await settle(fixture);

      await advanceToStep3(fixture);
      expect(text(fixture)).toContain('Paso 2 de 4');
      expect(patients.createMedicalHistory).not.toHaveBeenCalled();

      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);
      expect(patients.createPatient).toHaveBeenCalledTimes(2);
      expect(text(fixture)).toContain('Paso 3 de 4');
    });

    it('volver al paso 1 con la ficha ya creada la corrige, no crea otra', async () => {
      const { fixture, patients } = setup({});
      await settle(fixture);
      await advanceToStep3(fixture);

      step(fixture, Step1Stub).submitStep.emit({ firstName: 'Ana María' });
      await settle(fixture);

      expect(patients.updatePatient).toHaveBeenCalledWith('patient-new', { firstName: 'Ana María' });
      expect(patients.createPatient).toHaveBeenCalledTimes(1);
    });

    it('volver atrás no vacía los pasos anteriores (quedan montados, solo ocultos)', async () => {
      const { fixture } = setup({});
      await settle(fixture);
      await advanceToStep3(fixture);

      step(fixture, Step3Stub).back.emit();
      fixture.detectChanges();

      expect(text(fixture)).toContain('Paso 2 de 4');
      expect(fixture.debugElement.query(By.directive(Step1Stub))).toBeTruthy();
      expect(fixture.debugElement.query(By.directive(Step3Stub))).toBeTruthy();
      // El paso 1 y el 3 siguen en el DOM, ocultos; solo se ve el 2.
      expect((fixture.nativeElement as HTMLElement).querySelectorAll('.wizard__body > div[hidden]')).toHaveLength(2);
    });

    it('al corregir el paso 1 tras un rechazo, vuelve a crear con los datos corregidos', async () => {
      const { fixture, patients } = setup({});
      patients.createPatient.mockReturnValueOnce(
        throwError(() => ({ status: 409, error: { message: 'Ya existe Beto Bravo con ese documento' } })),
      );
      await settle(fixture);
      await advanceToStep3(fixture);

      step(fixture, Step1Stub).submitStep.emit({ firstName: 'Ana', dni: '999' });
      await settle(fixture);
      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);

      expect(patients.createPatient).toHaveBeenLastCalledWith({ firstName: 'Ana', dni: '999' });
      expect(text(fixture)).toContain('Paso 3 de 4');
    });
  });

  // El aviso al salir dice lo que de verdad se pierde.
  describe('cambios sin guardar', () => {
    const lost = (steps: string) =>
      `La ficha ya está guardada. Si sales, solo se pierde lo que no guardaste en ${steps}. ¿Salir de todos modos?`;

    it('sin escribir nada no hay nada que perder', async () => {
      const { fixture } = setup({});
      await settle(fixture);

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    });

    it('en los pasos 1 y 2 de un paciente nuevo se pierde todo', async () => {
      const { fixture } = setup({});
      await settle(fixture);
      typeIn(fixture, 1);
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

      await advanceToStep2(fixture);

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
      expect(fixture.componentInstance.unsavedChangesMessage()).toBe(UNSAVED_CHANGES_MESSAGE);
    });

    it('recién llegado al paso 3 ya está todo guardado; después solo se pierde ese paso', async () => {
      const { fixture } = setup({});
      const wizard = fixture.componentInstance;
      await settle(fixture);
      typeIn(fixture, 1);
      await advanceToStep2(fixture);
      typeIn(fixture, 2);
      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);
      expect(wizard.hasUnsavedChanges()).toBe(false);

      typeIn(fixture, 3);
      expect(wizard.hasUnsavedChanges()).toBe(true);
      expect(wizard.unsavedChangesMessage()).toBe(lost('«Higiene bucal»'));

      step(fixture, Step3Stub).submitStep.emit(HYGIENE);
      await settle(fixture);
      expect(wizard.hasUnsavedChanges()).toBe(false);
    });

    it('en el paso 4 lo dice el examen dental, y al guardarlo ya no falta nada', async () => {
      const { fixture } = setup({});
      const wizard = fixture.componentInstance;
      await settle(fixture);
      await advanceToStep3(fixture);
      step(fixture, Step3Stub).submitStep.emit(HYGIENE);
      await settle(fixture);
      expect(wizard.hasUnsavedChanges()).toBe(false);

      step(fixture, Step4Stub).pending.set(true);
      expect(wizard.unsavedChangesMessage()).toBe(lost('«Examen dental»'));

      step(fixture, Step4Stub).submitStep.emit({ findings: [] });
      await settle(fixture);
      expect(wizard.hasUnsavedChanges()).toBe(false);
    });

    it('si fallan los antecedentes, el paciente ya no cuenta como perdido', async () => {
      const { fixture, patients } = setup({});
      patients.createMedicalHistory.mockReturnValueOnce(httpError('Condición desconocida'));
      await settle(fixture);
      typeIn(fixture, 1);
      await advanceToStep2(fixture);
      typeIn(fixture, 2);
      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);

      expect(fixture.componentInstance.unsavedChangesMessage()).toBe(lost('«Antecedentes personales»'));
    });

    it('volver atrás y cambiar algo con un toque también cuenta, y nombra cada paso en orden', async () => {
      const { fixture } = setup({});
      await settle(fixture);
      await advanceToStep3(fixture);
      typeIn(fixture, 3);

      step(fixture, Step2Stub).edited.emit();
      step(fixture, Step1Stub).edited.emit();

      expect(fixture.componentInstance.unsavedChangesMessage()).toBe(
        lost('«Datos personales», «Antecedentes personales», «Higiene bucal»'),
      );
    });

    it('al corregir un diagnóstico, el aviso es el general', async () => {
      const { fixture } = setup({ existingPatientId: 'patient-1' });
      await settle(fixture);
      step(fixture, Step4Stub).pending.set(true);

      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
      expect(fixture.componentInstance.unsavedChangesMessage()).toBe(UNSAVED_CHANGES_MESSAGE);
    });
  });

  describe('alta completa de un paciente nuevo', () => {
    it('recorre los 4 pasos guardando cada uno y termina con la ficha registrada', async () => {
      const { fixture, patients, events } = setup({ userId: 'user-1' });
      await settle(fixture);
      expect(text(fixture)).toContain('Registro de nuevo paciente');
      expect(text(fixture)).toContain('Paso 1 de 4');

      step(fixture, Step1Stub).submitStep.emit({ firstName: 'Ana' });
      await settle(fixture);
      expect(patients.createPatient).not.toHaveBeenCalled();
      expect(text(fixture)).toContain('Paso 2 de 4');
      expect(step(fixture, Step2Stub).catalog()).toEqual([{ id: 'cond-1' }]);

      step(fixture, Step2Stub).submitStep.emit({ conditions: [] });
      await settle(fixture);
      expect(patients.createPatient).toHaveBeenCalledWith({ firstName: 'Ana', userId: 'user-1' });
      expect(patients.createMedicalHistory).toHaveBeenCalledWith('patient-new', { conditions: [] });

      step(fixture, Step3Stub).submitStep.emit({ hygieneHabits: { a: 1 }, clinicalExam: { b: 2 } });
      await settle(fixture);
      expect(patients.createHygieneHabits).toHaveBeenCalledWith('patient-new', { a: 1 });
      expect(patients.createClinicalExam).toHaveBeenCalledWith('patient-new', { b: 2 });
      expect(step(fixture, Step4Stub).catalog()).toEqual([{ id: 'cat-1' }]);

      step(fixture, Step4Stub).submitStep.emit({ findings: [] });
      await settle(fixture);
      expect(patients.createDentalExam).toHaveBeenCalledWith('patient-new', { findings: [] });
      expect(text(fixture)).toContain('¡Ficha registrada correctamente!');

      (fixture.nativeElement as HTMLElement)
        .querySelector<HTMLButtonElement>('.wizard__success-btn')!
        .click();
      expect(events.complete).toBe(1);
      // CLI-264: con el id de la ficha, para que la agenda le cree la cita.
      expect(events.completedId).toBe('patient-new');
    });

    it('marca los pasos completados en la barra de progreso', async () => {
      const { fixture } = setup({ userId: 'user-1' });
      await settle(fixture);

      step(fixture, Step1Stub).submitStep.emit({});
      await settle(fixture);

      const steps = (fixture.nativeElement as HTMLElement).querySelectorAll('li.wizard__step');
      expect(steps[0].classList).toContain('wizard__step--done');
      expect(steps[1].classList).toContain('wizard__step--active');
    });

    it('"atrás" vuelve al paso anterior', async () => {
      const { fixture } = setup({ userId: 'user-1' });
      await settle(fixture);
      step(fixture, Step1Stub).submitStep.emit({});
      await settle(fixture);

      step(fixture, Step2Stub).back.emit();
      fixture.detectChanges();

      expect(text(fixture)).toContain('Paso 1 de 4');
    });

    it('los pasos 2 a 4 no guardan nada si todavía no hay paciente', async () => {
      const { fixture, patients } = setup({ userId: 'user-1' });
      const wizard = fixture.componentInstance as unknown as Record<
        string,
        (data: unknown) => Promise<void>
      >;

      await wizard['onStep2Submit']({});
      await wizard['onStep3Submit']({ hygieneHabits: {}, clinicalExam: {} });
      await wizard['onStep4Submit']({});

      expect(patients.createMedicalHistory).not.toHaveBeenCalled();
      expect(patients.createHygieneHabits).not.toHaveBeenCalled();
      expect(patients.createDentalExam).not.toHaveBeenCalled();
    });

    it('"atrás" en el primer paso no hace nada', async () => {
      const { fixture } = setup({ userId: 'user-1' });
      await settle(fixture);

      (fixture.componentInstance as unknown as { goBack(): void }).goBack();
      fixture.detectChanges();

      expect(text(fixture)).toContain('Paso 1 de 4');
    });
  });

  describe('errores del backend', () => {
    it.each([
      ['el mensaje del backend', 'Ya existe un paciente con ese documento', 'Ya existe un paciente con ese documento'],
      [
        'las reglas de class-validator unidas',
        ['firstName es obligatorio', '', 'dni inválido'],
        'firstName es obligatorio dni inválido',
      ],
      ['el genérico si el mensaje viene vacío', '   ', 'Error al guardar los datos del paciente'],
      ['el genérico si la lista viene vacía', [''], 'Error al guardar los datos del paciente'],
      ['el genérico si el mensaje no es texto', 42, 'Error al guardar los datos del paciente'],
    ])('al crear el paciente muestra %s', async (_, message, expected) => {
      const { fixture, patients } = setup({ userId: 'user-1' });
      patients.createPatient.mockReturnValue(httpError(message));
      await settle(fixture);

      await advanceToStep3(fixture);

      expect(
        (fixture.nativeElement as HTMLElement).querySelector('.wizard__error')?.textContent,
      ).toContain(expected);
      expect(text(fixture)).toContain('Paso 2 de 4');
    });

    it.each([[null], ['texto plano'], [{ error: null }], [{ error: { sinMessage: true } }]])(
      'un error sin cuerpo usable (%o) muestra el genérico',
      async (err) => {
        const { fixture, patients } = setup({ userId: 'user-1' });
        patients.createPatient.mockReturnValue(throwError(() => err));
        await settle(fixture);

        await advanceToStep3(fixture);

        expect(text(fixture)).toContain('Error al guardar los datos del paciente');
      },
    );

    it.each([
      [2, 'createMedicalHistory', 'Error al guardar el historial médico'],
      [3, 'createHygieneHabits', 'Error al guardar la higiene bucal'],
      [4, 'createDentalExam', 'Error al guardar el examen dental'],
    ] as const)('si falla el paso %i, se queda ahí con su error', async (n, method, message) => {
      const { fixture, patients } = setup({ existingPatientId: 'patient-1', startStep: n });
      patients[method].mockReturnValue(throwError(() => new Error('500')));
      await settle(fixture);

      const stub = [Step2Stub, Step3Stub, Step4Stub][n - 2] as new () => {
        submitStep: { emit(v: unknown): void };
      };
      step(fixture, stub).submitStep.emit({ hygieneHabits: {}, clinicalExam: {} });
      await settle(fixture);

      expect(text(fixture)).toContain(message);
    });
  });

  // CLI-269: "Registrar diagnóstico" retoma la ficha donde quedó.
  describe('retomar una ficha a medias', () => {
    const HISTORY = { id: 'mh-1' };
    const HYGIENE_SAVED = { id: 'hh-1' };
    const EXAM_SAVED = { id: 'ce-1' };

    function resumeWith(saved: { history?: unknown; hygiene?: unknown; exam?: unknown }) {
      const ctx = setup({ existingPatientId: 'patient-1', existingPatient: { id: 'patient-1' }, startStep: 1, resume: true });
      ctx.patients.getMedicalHistory.mockReturnValue(of(saved.history ?? null));
      ctx.patients.getHygieneHabits.mockReturnValue(of(saved.hygiene ?? null));
      ctx.patients.getLatestClinicalExam.mockReturnValue(of(saved.exam ?? null));
      return ctx;
    }

    it('con los pasos 1 a 3 guardados abre directo en el paso 4, sin montar el paso 1', async () => {
      const { fixture } = resumeWith({ history: HISTORY, hygiene: HYGIENE_SAVED, exam: EXAM_SAVED });
      await settle(fixture);

      expect(text(fixture)).toContain('Paso 4 de 4');
      expect(fixture.debugElement.query(By.directive(Step4Stub))).toBeTruthy();
      expect(fixture.debugElement.query(By.directive(Step1Stub))).toBeNull();
    });

    it('"Atrás" muestra los pasos 3 y 2 con lo guardado', async () => {
      const { fixture } = resumeWith({ history: HISTORY, hygiene: HYGIENE_SAVED, exam: EXAM_SAVED });
      await settle(fixture);

      step(fixture, Step4Stub).back.emit();
      await settle(fixture);
      expect(step(fixture, Step3Stub).initialHygiene()).toBe(HYGIENE_SAVED);
      expect(step(fixture, Step3Stub).initialClinicalExam()).toBe(EXAM_SAVED);

      step(fixture, Step3Stub).back.emit();
      await settle(fixture);
      expect(step(fixture, Step2Stub).initial()).toBe(HISTORY);
    });

    it('volver a avanzar actualiza lo guardado del mismo paciente, sin crear otro', async () => {
      const { fixture, patients } = resumeWith({ history: HISTORY, hygiene: HYGIENE_SAVED, exam: EXAM_SAVED });
      await settle(fixture);
      step(fixture, Step4Stub).back.emit();
      await settle(fixture);

      step(fixture, Step3Stub).submitStep.emit(HYGIENE);
      await settle(fixture);

      expect(patients.createPatient).not.toHaveBeenCalled();
      expect(patients.createHygieneHabits).toHaveBeenCalledWith('patient-1', HYGIENE.hygieneHabits);
      expect(text(fixture)).toContain('Paso 4 de 4');
    });

    it('con el historial pero sin la higiene o el examen clínico, abre en el paso 3', async () => {
      const { fixture } = resumeWith({ history: HISTORY, hygiene: HYGIENE_SAVED });
      await settle(fixture);

      expect(text(fixture)).toContain('Paso 3 de 4');
    });

    it('sin nada guardado de los pasos 2 y 3 (p. ej. vino de una reserva web), abre en el paso 1', async () => {
      const { fixture } = resumeWith({});
      await settle(fixture);

      expect(text(fixture)).toContain('Paso 1 de 4');
    });

    it('si las lecturas fallan, abre en el paso 1 como antes', async () => {
      const { fixture, patients } = resumeWith({});
      patients.getMedicalHistory.mockReturnValue(throwError(() => new Error('500')));
      patients.getHygieneHabits.mockReturnValue(throwError(() => new Error('500')));
      patients.getLatestClinicalExam.mockReturnValue(throwError(() => new Error('500')));
      await settle(fixture);

      expect(text(fixture)).toContain('Paso 1 de 4');
    });

    it('mientras carga no muestra ningún paso', () => {
      const { fixture, patients } = resumeWith({});
      patients.getMedicalHistory.mockReturnValue(NEVER);
      fixture.detectChanges();

      expect(text(fixture)).toContain('Cargando la ficha del paciente');
      expect(fixture.debugElement.query(By.directive(Step1Stub))).toBeNull();
    });
  });

  describe('paciente existente', () => {
    it('por defecto abre el examen dental para corregir el vigente, con sus versiones', async () => {
      const { fixture, patients } = setup({ existingPatientId: 'patient-1' });
      await settle(fixture);

      expect(text(fixture)).toContain('Corregir diagnóstico');
      expect(patients.getCurrentDentalExam).toHaveBeenCalledWith('patient-1');
      const odontogram = step(fixture, Step4Stub);
      expect(odontogram.currentExam()).toEqual({ id: 'exam-1' });
      expect(odontogram.versions()).toEqual([{ id: 'exam-1' }]);
      expect(odontogram.patientId()).toBe('patient-1');
      expect(odontogram.frequentDiagnosisCodes()).toEqual(['caries']);
      // Entrando directo al examen no se muestra la barra de pasos.
      expect((fixture.nativeElement as HTMLElement).querySelector('.wizard__progress')).toBeNull();
    });

    it('"Nuevo diagnóstico" arranca en blanco y al guardar lo confirma como diagnóstico', async () => {
      const { fixture } = setup({ existingPatientId: 'patient-1', examMode: 'new' });
      await settle(fixture);
      expect(text(fixture)).toContain('Nuevo diagnóstico');
      expect(step(fixture, Step4Stub).mode()).toBe('new');

      step(fixture, Step4Stub).submitStep.emit({});
      await settle(fixture);

      expect(text(fixture)).toContain('¡Diagnóstico guardado!');
    });

    it('si el asistente guarda otra versión del diagnóstico, el paso recibe la vigente y su historial', async () => {
      const { fixture, patients } = setup({ existingPatientId: 'patient-1' });
      await settle(fixture);
      patients.getCurrentDentalExam.mockReturnValue(of({ id: 'exam-2' }));
      patients.getDentalExamVersions.mockReturnValue(of([{ id: 'exam-2' }, { id: 'exam-1' }]));

      TestBed.inject(ChatActionEvents).notifySettled('diagnosis_update');
      await settle(fixture);

      const odontogram = step(fixture, Step4Stub);
      expect(odontogram.currentExam()).toEqual({ id: 'exam-2' });
      expect(odontogram.versions()).toEqual([{ id: 'exam-2' }, { id: 'exam-1' }]);
    });

    it.each(['medical_history_update', 'patient_contact_update', 'treatment_record'])(
      'otra acción del asistente (%s) no vuelve a pedir el diagnóstico',
      async (kind) => {
        const { fixture, patients } = setup({ existingPatientId: 'patient-1' });
        await settle(fixture);
        patients.getCurrentDentalExam.mockClear();

        TestBed.inject(ChatActionEvents).notifySettled(kind);
        await settle(fixture);

        expect(patients.getCurrentDentalExam).not.toHaveBeenCalled();
      },
    );

    it('en el alta de un paciente nuevo no hay diagnóstico que volver a pedir', async () => {
      const { fixture, patients } = setup();
      await settle(fixture);

      TestBed.inject(ChatActionEvents).notifySettled('diagnosis_update');
      await settle(fixture);

      expect(patients.getCurrentDentalExam).not.toHaveBeenCalled();
    });

    it('cerrar el examen sin cambios cancela el wizard', async () => {
      const { fixture, events } = setup({ existingPatientId: 'patient-1' });
      await settle(fixture);

      step(fixture, Step4Stub).closeWithoutChanges.emit();

      expect(events.cancelled).toBe(1);
    });

    it('"Registrar diagnóstico" edita la ficha existente desde el paso 1', async () => {
      const patient = { id: 'patient-1', firstName: 'Ana' };
      const { fixture, patients } = setup({
        existingPatientId: 'patient-1',
        existingPatient: patient,
        startStep: 1,
      });
      await settle(fixture);
      expect(text(fixture)).toContain('Registrar diagnóstico');
      expect(step(fixture, Step1Stub).existingPatient()).toBe(patient);

      step(fixture, Step1Stub).submitStep.emit({ firstName: 'Ana María' });
      await settle(fixture);

      expect(patients.updatePatient).toHaveBeenCalledWith('patient-1', { firstName: 'Ana María' });
      expect(patients.createPatient).not.toHaveBeenCalled();
    });

    it('al editar solo monta el paso donde arranca, sin pasar por el paso 1 (CLI-182)', async () => {
      const { fixture } = setup({ existingPatientId: 'patient-1', startStep: 2 });
      await settle(fixture);

      expect(fixture.debugElement.query(By.directive(Step2Stub))).toBeTruthy();
      expect(fixture.debugElement.query(By.directive(Step1Stub))).toBeNull();
    });

    it('desde la agenda abre el historial clínico (paso 2)', async () => {
      const { fixture } = setup({ existingPatientId: 'patient-1', startStep: 2 });
      await settle(fixture);

      expect(text(fixture)).toContain('Completar historial clínico');
      expect(text(fixture)).toContain('Paso 2 de 4');
    });

    it('al abrir el historial (paso 2) lo precarga con lo guardado, para no pisarlo (CLI-269)', async () => {
      const history = { id: 'mh-1' };
      const { fixture, patients } = setup({ existingPatientId: 'patient-1', startStep: 2 });
      patients.getMedicalHistory.mockReturnValue(of(history));
      await settle(fixture);

      expect(step(fixture, Step2Stub).initial()).toBe(history);
    });

        it('si el examen previo no carga, arranca sin él', async () => {
      const { fixture, patients } = setup({ existingPatientId: 'patient-1' });
      patients.getCurrentDentalExam.mockReturnValue(throwError(() => new Error('404')));
      await settle(fixture);

      expect(step(fixture, Step4Stub).currentExam()).toBeNull();
    });
  });

  it('si los catálogos no cargan, los pasos arrancan sin opciones', async () => {
    const { fixture, diagnoses, conditions } = setup({ existingPatientId: 'patient-1' });
    diagnoses.getCatalog.mockReturnValue(throwError(() => new Error('500')));
    conditions.getCatalog.mockReturnValue(throwError(() => new Error('500')));
    await settle(fixture);

    expect(step(fixture, Step4Stub).catalog()).toEqual([]);
  });

  it('volver a la lista desde el encabezado cancela', async () => {
    const { fixture, events } = setup({ userId: 'user-1' });
    await settle(fixture);

    (fixture.nativeElement as HTMLElement)
      .querySelector<HTMLButtonElement>('app-page-header button')!
      .click();

    expect(events.cancelled).toBe(1);
  });
});
