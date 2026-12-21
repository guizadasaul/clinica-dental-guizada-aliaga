import { Component, input, output } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { PatientsPageComponent } from './patients-page';
import { PatientsListComponent, type PatientsListState } from '../patients-list/patients-list';
import type { Patient } from '../../models/patient.model';

@Component({ selector: 'app-patients-list', standalone: true, template: 'lista' })
class PatientsListStub {
  readonly initialState = input<PatientsListState>({ q: '', mine: false, page: 1 });
  readonly stateChange = output<PatientsListState>();
  readonly startWizard = output<string>();
  readonly newPatient = output<void>();
  readonly registerDiagnosis = output<Patient>();
  readonly registerTreatment = output<string>();
}

function setup(query: { q?: string; mios?: string; pagina?: string } = {}) {
  TestBed.configureTestingModule({ imports: [PatientsPageComponent], providers: [provideRouter([])] });
  TestBed.overrideComponent(PatientsPageComponent, {
    remove: { imports: [PatientsListComponent] },
    add: { imports: [PatientsListStub] },
  });
  const fixture = TestBed.createComponent(PatientsPageComponent);
  for (const [key, value] of Object.entries(query)) {
    fixture.componentRef.setInput(key, value);
  }
  fixture.detectChanges();
  const list = fixture.debugElement.query(By.directive(PatientsListStub)).componentInstance as PatientsListStub;
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
  return { list, navigate };
}

describe('PatientsPageComponent', () => {
  it('la búsqueda, "Los míos" y la página salen de la URL', () => {
    const { list } = setup({ q: 'ana', mios: '1', pagina: '3' });

    expect(list.initialState()).toEqual({ q: 'ana', mine: true, page: 3 });
  });

  it('sin nada en la URL arranca con todos, en la página 1 (y una página inválida también)', () => {
    expect(setup().list.initialState()).toEqual({ q: '', mine: false, page: 1 });
    TestBed.resetTestingModule();
    expect(setup({ pagina: 'abc' }).list.initialState().page).toBe(1);
  });

  it('lo que cambia en la lista queda en la URL sin llenar el historial', () => {
    const { list, navigate } = setup();

    list.stateChange.emit({ q: '  luis ', mine: true, page: 2 });
    list.stateChange.emit({ q: '', mine: false, page: 1 });

    expect(navigate).toHaveBeenNthCalledWith(1, [], { queryParams: { q: 'luis', mios: 1, pagina: 2 }, replaceUrl: true });
    expect(navigate).toHaveBeenNthCalledWith(2, [], { queryParams: { q: null, mios: null, pagina: null }, replaceUrl: true });
  });

  it('cada acción de la fila lleva a su pantalla', () => {
    const { list, navigate } = setup();

    list.startWizard.emit('user-1');
    list.newPatient.emit();
    list.registerDiagnosis.emit({ id: 'patient-1' } as Patient);
    list.registerTreatment.emit('patient-1');

    expect(navigate.mock.calls).toEqual([
      [['/dashboard/pacientes/nuevo'], { queryParams: { usuario: 'user-1' } }],
      [['/dashboard/pacientes/nuevo']],
      [['/dashboard/pacientes', 'patient-1', 'diagnostico'], { queryParams: { modo: 'registrar' } }],
      [['/dashboard/pacientes', 'patient-1', 'tratamiento']],
    ]);
  });
});
