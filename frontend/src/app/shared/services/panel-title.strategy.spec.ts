import { TestBed } from '@angular/core/testing';
import { Component } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { provideRouter, TitleStrategy } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { PanelTitleStrategy } from './panel-title.strategy';

@Component({ selector: 'app-blank', standalone: true, template: '' })
class BlankComponent {}

describe('PanelTitleStrategy', () => {
  beforeEach(() => {
    TestBed.inject(Title).setTitle('Clínica Guizada Aliaga');
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'agenda', title: 'Agenda', component: BlankComponent },
          { path: 'sin-titulo', component: BlankComponent },
        ]),
        { provide: TitleStrategy, useExisting: PanelTitleStrategy },
      ],
    });
  });

  it('el título de la pestaña dice la sección y la clínica', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/agenda');

    expect(TestBed.inject(Title).getTitle()).toBe('Agenda · Clínica Guizada Aliaga');
  });

  it('una ruta sin título vuelve al título de la página', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/agenda');
    await harness.navigateByUrl('/sin-titulo');

    expect(TestBed.inject(Title).getTitle()).toBe('Clínica Guizada Aliaga');
  });

  it('la ficha pone el nombre del paciente cuando llega', () => {
    TestBed.inject(PanelTitleStrategy).setPageTitle('Ana Pérez');

    expect(TestBed.inject(Title).getTitle()).toBe('Ana Pérez · Clínica Guizada Aliaga');
  });
});
