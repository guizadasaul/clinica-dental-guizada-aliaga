import { TestBed } from '@angular/core/testing';
import { GoogleButtonComponent } from './google-button';

describe('GoogleButtonComponent', () => {
  function setup() {
    const fixture = TestBed.createComponent(GoogleButtonComponent);
    const pressed = vi.fn();
    fixture.componentInstance.pressed.subscribe(pressed);
    fixture.detectChanges();
    const button = (fixture.nativeElement as HTMLElement).querySelector('button')!;
    return { fixture, button, pressed };
  }

  it('avisa cuando lo tocan', () => {
    const { button, pressed } = setup();

    button.click();

    expect(button.textContent).toContain('Continuar con Google');
    expect(pressed).toHaveBeenCalledTimes(1);
  });

  it('mientras conecta lo dice y no se puede tocar', () => {
    const { fixture, button, pressed } = setup();
    fixture.componentRef.setInput('loading', true);
    fixture.detectChanges();

    button.click();

    expect(button.textContent).toContain('Conectando');
    expect(pressed).not.toHaveBeenCalled();
  });
});
