import { TestBed } from '@angular/core/testing';
import { StepMedicalHistoryComponent } from './step-medical-history';
import type { CreateMedicalHistoryRequest } from '../../../../models/patient.request';
import type { MedicalCondition } from '../../../../../medical-conditions/models/medical-condition.model';

const CATALOG: MedicalCondition[] = [
  { id: 'cond-1', code: 'diabetes', name: 'Diabetes', displayOrder: 0 },
  { id: 'cond-2', code: 'asma', name: 'Asma', displayOrder: 1 },
];

function setup() {
  TestBed.configureTestingModule({
    imports: [StepMedicalHistoryComponent],
  });
  const fixture = TestBed.createComponent(StepMedicalHistoryComponent);
  fixture.componentRef.setInput('catalog', CATALOG);
  return fixture;
}

function el<T extends Element>(fixture: ReturnType<typeof setup>, selector: string): T {
  return (fixture.nativeElement as HTMLElement).querySelector(selector) as T;
}

function elAll<T extends Element>(fixture: ReturnType<typeof setup>, selector: string): T[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(selector)) as T[];
}

function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function submitForm(fixture: ReturnType<typeof setup>): void {
  el<HTMLFormElement>(fixture, 'form').dispatchEvent(new Event('submit'));
}

async function settle(fixture: ReturnType<typeof setup>): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
}

function futureIsoDate(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

describe('StepMedicalHistoryComponent', () => {
  it('quitar un medicamento avisa que hay un cambio (es un toque, no algo escrito)', async () => {
    const fixture = setup();
    await settle(fixture);
    const edited = vi.fn();
    fixture.componentInstance.edited.subscribe(edited);
    el<HTMLButtonElement>(fixture, '.mh-step__add-medication').click();
    await settle(fixture);
    // Una fila vacía todavía no es un cambio.
    expect(edited).not.toHaveBeenCalled();

    el<HTMLButtonElement>(fixture, '[aria-label="Quitar medicamento"]').click();

    expect(edited).toHaveBeenCalledTimes(1);
  });

  it('renders one checkbox per condition in the catalog', async () => {
    const fixture = setup();
    await settle(fixture);

    expect(elAll(fixture, '.mh-step__condition').length).toBe(CATALOG.length);
  });

  it('emits the checked condition codes on submit, with no detail fields touched', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    const [firstCheckbox] = elAll<HTMLInputElement>(fixture, '.mh-step__condition input[type="checkbox"]');
    firstCheckbox.checked = true;
    firstCheckbox.dispatchEvent(new Event('change'));
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].conditions).toEqual([{ code: 'diabetes', notes: undefined }]);
  });

  it('una condición marcada solo pide notas, sin fecha de diagnóstico (CLI-176)', async () => {
    const fixture = setup();
    await settle(fixture);

    const [firstCheckbox] = elAll<HTMLInputElement>(fixture, '.mh-step__condition input[type="checkbox"]');
    firstCheckbox.checked = true;
    firstCheckbox.dispatchEvent(new Event('change'));
    await settle(fixture);

    const detail = elAll<HTMLElement>(fixture, '.mh-step__condition-detail')[0];
    expect(detail.querySelector('input[type="date"]')).toBeNull();
    expect(detail.querySelector('input[aria-label="Notas de la condición"]')).not.toBeNull();
  });

  it('unchecking a condition removes it and its detail fields from the submitted payload', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    const [firstCheckbox] = elAll<HTMLInputElement>(fixture, '.mh-step__condition input[type="checkbox"]');
    firstCheckbox.checked = true;
    firstCheckbox.dispatchEvent(new Event('change'));
    await settle(fixture);
    firstCheckbox.checked = false;
    firstCheckbox.dispatchEvent(new Event('change'));
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted[0].conditions).toEqual([]);
  });

  it('adds a medication row and includes it in the submitted payload', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    el<HTMLButtonElement>(fixture, '.mh-step__add-medication').click();
    await settle(fixture);

    const [drugName] = elAll<HTMLInputElement>(fixture, '.mh-step__medication-row input[placeholder="Fármaco"]');
    type(drugName, 'Metformina');
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted[0].medications).toEqual([
      { drugName: 'Metformina', dose: undefined, frequency: undefined, startedAt: undefined },
    ]);
  });

  it('el fármaco se guarda con mayúscula inicial y un solo espacio; la dosis no se capitaliza (CLI-183)', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    el<HTMLButtonElement>(fixture, '.mh-step__add-medication').click();
    await settle(fixture);
    const [drugName] = elAll<HTMLInputElement>(fixture, '.mh-step__medication-row input[placeholder="Fármaco"]');
    type(drugName, '  metformina   xr ');
    drugName.dispatchEvent(new Event('blur'));
    await settle(fixture);
    const [dose] = elAll<HTMLInputElement>(fixture, '.mh-step__medication-row input[placeholder="Dosis"]');
    type(dose, ' 850   mg ');
    await settle(fixture);

    expect(
      elAll<HTMLInputElement>(fixture, '.mh-step__medication-row input[placeholder="Fármaco"]')[0].value,
    ).toBe('Metformina Xr');

    submitForm(fixture);
    await settle(fixture);

    expect(emitted[0].medications).toEqual([
      { drugName: 'Metformina Xr', dose: '850 mg', frequency: undefined, startedAt: undefined },
    ]);
  });

  it('rejects a medication row where dose was filled but drugName was left empty, without emitting', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    el<HTMLButtonElement>(fixture, '.mh-step__add-medication').click();
    await settle(fixture);
    const [dose] = elAll<HTMLInputElement>(fixture, '.mh-step__medication-row input[placeholder="Dosis"]');
    type(dose, '850mg');
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
  });

  it('silently drops a fully empty medication row instead of blocking submit', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    el<HTMLButtonElement>(fixture, '.mh-step__add-medication').click();
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(1);
    expect(emitted[0].medications).toEqual([]);
  });

  it('rejects a future gestationLmpDate, without emitting', async () => {
    const fixture = setup();
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    type(el<HTMLInputElement>(fixture, '#gestationLmpDate'), futureIsoDate(10));
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toHaveLength(0);
    expect(el(fixture, '#gestationLmpDate-err')).toBeTruthy();
  });

  it('emits back on the "Anterior" button', async () => {
    const fixture = setup();
    await settle(fixture);
    let backEmitted = false;
    fixture.componentInstance.back.subscribe(() => (backEmitted = true));

    el<HTMLButtonElement>(fixture, '.step-form__actions button[type="button"]').click();

    expect(backEmitted).toBe(true);
  });

  // CLI-269: al retomar la ficha, lo guardado aparece y se vuelve a mandar igual.
  it('con lo ya guardado arranca lleno y, sin tocar nada, manda lo mismo', async () => {
    const fixture = setup();
    fixture.componentRef.setInput('initial', {
      id: 'mh-1',
      patientId: 'patient-1',
      conditions: [{ code: 'asma', name: 'Asma', notes: 'Usa inhalador' }],
      otherDiseases: 'Gastritis crónica',
      gestationLmpDate: null,
      gestationTrimester: null,
      anesthesiaReactions: false,
      medications: [{ id: 'm-1', drugName: 'Salbutamol', dose: '100 mcg', frequency: null, startedAt: '2026-01-10T00:00:00.000Z' }],
      updatedAt: '2026-10-01T00:00:00.000Z',
    });
    await settle(fixture);
    const emitted: CreateMedicalHistoryRequest[] = [];
    fixture.componentInstance.submitStep.subscribe((v) => emitted.push(v));

    const boxes = elAll<HTMLInputElement>(fixture, 'input[type="checkbox"]');
    expect(boxes.map((b) => b.checked)).toEqual([false, true]);
    submitForm(fixture);
    await settle(fixture);

    expect(emitted).toEqual([
      {
        conditions: [{ code: 'asma', notes: 'Usa inhalador' }],
        otherDiseases: 'Gastritis crónica',
        gestationLmpDate: undefined,
        anesthesiaReactions: false,
        medications: [{ drugName: 'Salbutamol', dose: '100 mcg', frequency: undefined, startedAt: '2026-01-10' }],
      },
    ]);
  });
});
