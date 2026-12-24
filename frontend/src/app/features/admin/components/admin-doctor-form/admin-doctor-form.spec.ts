import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AdminDoctorFormComponent } from './admin-doctor-form';
import { DoctorDraft } from './doctor-draft';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { doctorDetail } from '../../testing/admin-doctor.fixtures';

function setup() {
  const service = { create: vi.fn().mockReturnValue(of({ doctor: doctorDetail() })) };
  TestBed.configureTestingModule({
    imports: [AdminDoctorFormComponent],
    providers: [
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AdminDoctorsService, useValue: service },
    ],
  });
  const fixture = TestBed.createComponent(AdminDoctorFormComponent);
  const draft = new DoctorDraft();
  fixture.componentRef.setInput('draft', draft);
  const created = vi.fn();
  fixture.componentInstance.created.subscribe(created);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const type = (selector: string, value: string) => {
    const field = root.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  };
  const submit = async () => {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const choose = (title: string) => {
    root.querySelector<HTMLInputElement>(`input[value="${title}"]`)!.click();
    fixture.detectChanges();
  };
  const alerts = () => [...root.querySelectorAll('[role="alert"]')].map((a) => a.textContent?.trim());
  return { fixture, root, draft, service, created, type, submit, choose, alerts };
}

describe('AdminDoctorFormComponent', () => {
  it('arma el nombre público con el título y el primer apellido, y crea sin horario', async () => {
    const { root, type, choose, submit, service, created } = setup();
    choose('Dra.');
    type('#doctor-first-name', 'ana maría');
    type('#doctor-paternal', 'rojas');
    type('#doctor-maternal', 'vega');
    type('#doctor-email', ' Ana@Example.com ');
    type('#doctor-specialty', 'ortodoncia');

    expect(root.querySelector('.form__hint strong')?.textContent).toBe('Dra. Ana María Rojas');
    await submit();

    expect(service.create).toHaveBeenCalledWith({
      displayName: 'Dra. Ana María Rojas',
      firstName: 'Ana María',
      lastNamePaternal: 'Rojas',
      lastNameMaternal: 'Vega',
      email: 'ana@example.com',
      phone: undefined,
      specialty: 'Ortodoncia',
      scheduleBlocks: [],
    });
    expect(created).toHaveBeenCalledWith(expect.objectContaining({ id: 'doctor-1' }));
  });

  it('alcanza con el teléfono', async () => {
    const { type, choose, submit, service } = setup();
    choose('Dr.');
    type('#doctor-first-name', 'Luis');
    type('#doctor-paternal', 'Soto');
    type('.phone-input__national', '71234567');
    await submit();

    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: undefined, phone: '+59171234567' }),
    );
  });

  it('si falta algo, dice qué en cada lugar y no crea', async () => {
    const { alerts, submit, service } = setup();
    await submit();

    expect(service.create).not.toHaveBeenCalled();
    expect(alerts()).toEqual([
      'Elige Dr. o Dra.',
      'El nombre es obligatorio.',
      'El apellido paterno es obligatorio.',
      'Escribe un correo o un teléfono.',
    ]);
  });

  it('un correo mal escrito no pasa, aunque haya teléfono', async () => {
    const { type, choose, submit, service, alerts } = setup();
    choose('Dr.');
    type('#doctor-first-name', 'Luis');
    type('#doctor-paternal', 'Soto');
    type('.phone-input__national', '71234567');
    type('#doctor-email', 'luis');
    await submit();

    expect(service.create).not.toHaveBeenCalled();
    expect(alerts()[0]).toContain('Revisa el correo');
  });

  it.each([
    [new HttpErrorResponse({ status: 409 }), 'Ya hay una cuenta con ese correo'],
    [new HttpErrorResponse({ status: 500 }), 'No pudimos crear al doctor'],
  ])('si la API lo rechaza lo explica y conserva lo escrito', async (failure, message) => {
    const { root, type, choose, submit, service, alerts, draft, created } = setup();
    service.create.mockReturnValue(throwError(() => failure));
    choose('Dr.');
    type('#doctor-first-name', 'Luis');
    type('#doctor-paternal', 'Soto');
    type('#doctor-email', 'luis@example.com');
    await submit();

    expect(alerts()).toEqual([expect.stringContaining(message)]);
    expect(created).not.toHaveBeenCalled();
    expect(draft.dirty()).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false);
  });
});

describe('DoctorDraft', () => {
  it('sabe si hay algo escrito, y reset lo deja como nuevo', () => {
    const draft = new DoctorDraft();
    expect(draft.dirty()).toBe(false);
    // El selector de teléfono avisa solo el indicativo: no es un dato escrito.
    draft.phone.set('+591');
    expect(draft.dirty()).toBe(false);

    draft.title.set('Dr.');
    draft.firstName.set('Luis');
    expect(draft.dirty()).toBe(true);
    draft.check();
    draft.reset();

    expect(draft.dirty()).toBe(false);
    expect(draft.attempted()).toBe(false);
    expect(draft.publicName()).toBe('');
  });
});
