import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { DoctorRowsComponent } from './doctor-rows';
import { REGISTERED_EMAIL_HINT } from './doctor-rows.copy';
import type { EditableDoctor } from '../../models/doctor-profile.model';

/** Las filas del propio doctor se prueban en `doctor-profile.spec.ts`; aquí, lo que suma el administrador. */
const DOCTOR = {
  id: 'doctor-1',
  displayName: 'Dr. Juan Pérez',
  firstName: 'Juan',
  lastNamePaternal: 'Pérez',
  lastNameMaternal: null,
  email: 'juan@example.com',
  phone: '+59170011122',
  specialty: 'Ortodoncia',
  photoUrl: null,
  displayOrder: 3,
  isBookable: true,
  registrationStatus: 'active',
  bio: null,
  color: '#2563eb',
  scheduleBlocks: [],
} as unknown as EditableDoctor;

function setup(extra: Partial<EditableDoctor> = {}, readOnly = false) {
  TestBed.configureTestingModule({ providers: [provideTranslateService({ defaultLanguage: 'es' })] });
  const fixture = TestBed.createComponent(DoctorRowsComponent);
  const profile = { ...DOCTOR, ...extra } as EditableDoctor;
  const persist = vi.fn((changes: object) => of({ ...profile, ...changes } as never));
  const saved = vi.fn();
  fixture.componentRef.setInput('profile', profile);
  fixture.componentRef.setInput('persist', persist);
  fixture.componentRef.setInput('voice', 'admin');
  fixture.componentRef.setInput('readOnly', readOnly);
  fixture.componentInstance.saved.subscribe(saved);
  const root = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const click = async (selector: string) => {
    root.querySelector<HTMLButtonElement>(selector)!.click();
    await settle();
  };
  const edit = async (row: string, value: string) => {
    await click(`[data-toggle="${row}"]`);
    const input = root.querySelector<HTMLInputElement>(`#${row}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    await click('[data-action="save"]');
  };
  const row = (id: string) => root.querySelector(`[data-row="${id}"]`)?.textContent?.replace(/\s+/g, ' ');
  return { fixture, root, persist, saved, settle, click, edit, row };
}

describe('DoctorRowsComponent, para el administrador', () => {
  it('muestra y oculta al doctor en la web con un toque', async () => {
    const { settle, click, persist, saved, row } = setup();
    await settle();

    expect(row('isBookable')).toContain('Sí, los pacientes pueden reservar');
    await click('[data-toggle="isBookable"]');

    expect(persist).toHaveBeenCalledWith({ isBookable: false });
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ isBookable: false }));
  });

  it('si no se pudo, lo dice en esa fila', async () => {
    const { settle, click, persist, saved, row } = setup({ isBookable: false });
    persist.mockReturnValue(throwError(() => new Error('500')));
    await settle();

    await click('[data-toggle="isBookable"]');

    expect(row('isBookable')).toContain('No pudimos guardar el cambio');
    expect(saved).not.toHaveBeenCalled();
  });

  it('con otra fila a medio cambiar, primero pide guardarla o cancelarla', async () => {
    const { root, settle, click, persist } = setup();
    await settle();
    await click('[data-toggle="email"]');
    const email = root.querySelector<HTMLInputElement>('#email')!;
    email.value = 'otro@example.com';
    email.dispatchEvent(new Event('input'));

    await click('[data-toggle="isBookable"]');

    expect(persist).not.toHaveBeenCalled();
    expect(root.querySelector('[data-editor="email"]')?.textContent).toContain('Guarda o cancela este cambio');
  });

  it('a quien no se registró le dice que aparecerá sola, sin botón', async () => {
    const { root, settle, row } = setup({ registrationStatus: 'pending', isBookable: false });
    await settle();

    expect(row('isBookable')).toContain('Aparece sola cuando el doctor se registre');
    expect(root.querySelector('[data-toggle="isBookable"]')).toBeNull();
  });

  it('el correo se cambia; si ya se registró, avisa que vuelve al de su cuenta', async () => {
    const { root, settle, click, edit, persist } = setup();
    await settle();

    await click('[data-toggle="email"]');
    expect(root.querySelector('#email-hint')?.textContent).toBe(REGISTERED_EMAIL_HINT);
    await click('[data-action="cancel"]');
    await edit('email', 'mal');
    expect(root.querySelector('#email-err')?.textContent).toContain('Revisa el correo');
    expect(persist).not.toHaveBeenCalled();
  });

  it('el lugar en la lista viaja como número, y la foto pide una dirección completa', async () => {
    const { root, settle, click, edit, persist } = setup();
    await settle();

    await edit('displayOrder', '1');
    expect(persist).toHaveBeenLastCalledWith({ displayOrder: 1 });
    await edit('displayOrder', 'uno');
    expect(root.querySelector('#displayOrder-err')?.textContent).toContain('Escribe solo el número');
    await click('[data-action="cancel"]');
    for (const wrong of ['foto.jpg', 'ftp://example.com/foto.jpg', 'https://foto']) {
      await edit('photoUrl', wrong);
      expect(root.querySelector('#photoUrl-err')?.textContent).toContain('https://');
      await click('[data-action="cancel"]');
    }
    await edit('photoUrl', 'https://example.com/juan.jpg');
    expect(persist).toHaveBeenLastCalledWith({ photoUrl: 'https://example.com/juan.jpg' });
  });

  it('con la foto cargada, se ve', async () => {
    const { root, settle } = setup({ photoUrl: 'https://example.com/juan.jpg' });
    await settle();

    expect(root.querySelector<HTMLImageElement>('.row__photo')!.src).toBe('https://example.com/juan.jpg');
  });

  it('solo para leer no ofrece ningún botón', async () => {
    const { root, settle } = setup({}, true);
    await settle();

    expect(root.querySelectorAll('button')).toHaveLength(0);
  });
});
