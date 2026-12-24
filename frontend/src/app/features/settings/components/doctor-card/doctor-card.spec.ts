import { TestBed } from '@angular/core/testing';
import { DoctorCardComponent } from './doctor-card';

function setup(inputs: Record<string, unknown>) {
  const fixture = TestBed.createComponent(DoctorCardComponent);
  for (const [key, value] of Object.entries({ name: 'Dra. María López', screen: 'Mi perfil', ...inputs })) {
    fixture.componentRef.setInput(key, value);
  }
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}
const text = (el: Element | null) => el?.textContent?.replace(/\s+/g, ' ').trim();

describe('DoctorCardComponent', () => {
  it('el nombre es el título, con la pantalla para lectores', () => {
    const root = setup({ specialty: 'Ortodoncia', color: '#2563eb' });

    expect(text(root.querySelector('h1'))).toBe('Mi perfil: Dra. María López');
    expect(text(root.querySelector('.who__avatar'))).toBe('ML');
    expect(root.querySelector<HTMLElement>('.who__avatar')!.style.getPropertyValue('--agenda-color')).toBe('#2563eb');
    expect(text(root.querySelector('.who__specialty'))).toBe('Ortodoncia');
    expect(root.querySelector('.who__state')).toBeNull();
  });

  it('sin nombre, el título es la pantalla', () => {
    const root = setup({ name: '' });

    expect(text(root.querySelector('h1'))).toBe('Mi perfil');
    expect(text(root.querySelector('.who__avatar'))).toBe('person');
  });

  it('muestra el estado, en verde si todo está en orden', () => {
    const on = setup({ state: { icon: 'public', text: 'Visible', on: true } });
    expect(on.querySelector('.who__state--on')?.textContent).toContain('Visible');
    const off = setup({ state: { icon: 'public_off', text: 'Oculto', on: false } });
    expect(off.querySelector('.who__state--on')).toBeNull();
  });
});
