import { TestBed } from '@angular/core/testing';
import { ToothNumbersInputComponent } from './tooth-numbers-input';

function setup(teeth: number[] = []) {
  const fixture = TestBed.createComponent(ToothNumbersInputComponent);
  fixture.componentRef.setInput('inputId', 'piezas');
  fixture.componentRef.setInput('hint', 'Vacío si es de toda la boca.');
  fixture.componentRef.setInput('teeth', teeth);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const input = root.querySelector('input')!;
  const type = (value: string) => {
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  const help = () => root.querySelector('.teeth__help')?.textContent?.trim();
  return { fixture, root, input, type, help, teeth: () => fixture.componentInstance.teeth() };
}

describe('ToothNumbersInputComponent', () => {
  it('a los dos dígitos queda como ficha y el campo se vacía', () => {
    const { type, input, teeth, root } = setup();

    type('3');
    expect(teeth()).toEqual([]);
    type('36');

    expect(teeth()).toEqual([36]);
    expect(input.value).toBe('');
    expect(root.querySelector('.teeth__chip')?.textContent).toContain('36');
  });

  it('acepta varias pegadas de una vez, sin repetir', () => {
    const { type, teeth } = setup([36]);

    type('36, 37 y 46');

    expect(teeth()).toEqual([36, 37, 46]);
  });

  it('una pieza que no existe se explica y queda escrita para corregirla', () => {
    const { type, input, teeth, help, fixture } = setup();

    type('19');
    expect(help()).toBe('La pieza 19 no existe.');
    expect(input.value).toBe('19');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(teeth()).toEqual([]);

    type('1');
    expect(fixture.componentInstance.problem()).toBeNull();
    expect(help()).toBe('Vacío si es de toda la boca.');
  });

  it('salir con un solo número avisa que falta el otro', () => {
    const { type, input, fixture, help } = setup();

    type('3');
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();

    expect(help()).toContain('Escribe los dos números');
  });

  it('se quitan con su botón, o borrando con el campo vacío', () => {
    const { root, input, fixture, teeth, type } = setup([36, 37, 46]);

    root.querySelector<HTMLButtonElement>('[aria-label="Quitar pieza 36"]')!.click();
    expect(teeth()).toEqual([37, 46]);

    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    fixture.detectChanges();
    expect(teeth()).toEqual([37]);

    type('4');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace' }));
    expect(teeth()).toEqual([37]);
  });
});
