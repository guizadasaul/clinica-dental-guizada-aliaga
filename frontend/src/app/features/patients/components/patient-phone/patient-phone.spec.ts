import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { PatientPhoneComponent } from './patient-phone';
import { PatientsService } from '../../services/patients.service';
import { ToastService } from '../../../../shared/services/toast.service';
import type { Patient } from '../../models/patient.model';

const TAKEN = 'Ese teléfono ya es de Rosa Rojas. Si es de un familiar, deja vacío el teléfono del paciente.';

function setup(phone: string | null = '+59171234567', shared = false) {
  const updatePatient = vi.fn((_id: string, data: { phone: string | null }) => of({ id: 'patient-1', ...data } as Patient));
  TestBed.configureTestingModule({
    imports: [PatientPhoneComponent],
    providers: [
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: PatientsService, useValue: { updatePatient } },
    ],
  });
  const fixture = TestBed.createComponent(PatientPhoneComponent);
  fixture.componentRef.setInput('patientId', 'patient-1');
  fixture.componentRef.setInput('phone', phone);
  fixture.componentRef.setInput('shared', shared);
  const saved = vi.fn((patient: Patient) => fixture.componentRef.setInput('phone', patient.phone));
  fixture.componentInstance.saved.subscribe(saved);
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const click = async (label: string) => {
    [...root.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(label))!.click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const type = (digits: string) => {
    const input = root.querySelector<HTMLInputElement>('.phone-input__national')!;
    input.value = digits;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  };
  return { fixture, root, updatePatient, saved, click, type, toasts: TestBed.inject(ToastService) };
}

describe('PatientPhoneComponent', () => {
  it('muestra el número y, solo si está repetido, lo avisa', () => {
    const { root, fixture } = setup();
    expect(root.textContent).toContain('+591 71234567');
    expect(root.querySelector('.phone__shared')).toBeNull();

    fixture.componentRef.setInput('shared', true);
    fixture.detectChanges();
    expect(root.querySelector('.phone__shared')?.textContent).toContain('está en más de una ficha');
  });

  it('cambia el número y lo avisa', async () => {
    const { root, updatePatient, saved, click, type, toasts } = setup();

    await click('Cambiar');
    type('70099887');
    await click('Guardar');

    expect(updatePatient).toHaveBeenCalledWith('patient-1', { phone: '+59170099887' });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(root.querySelector('form')).toBeNull();
    expect(root.textContent).toContain('+591 70099887');
    expect(toasts.current()?.message).toBe('Teléfono guardado.');
  });

  it('vacío o a medias no se manda, y Cancelar deja el de antes', async () => {
    const { root, updatePatient, click, type } = setup(null);

    await click('Agregar');
    await click('Guardar');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Escribe el número.');
    type('7123');
    await click('Guardar');
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('no está completo');
    await click('Cancelar');

    expect(updatePatient).not.toHaveBeenCalled();
    expect(root.textContent).toContain('Sin teléfono registrado');
  });

  it('si es de otra persona, dice de quién y no cierra el formulario', async () => {
    const { root, updatePatient, click, type } = setup();
    updatePatient.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409, error: { message: TAKEN } })),
    );

    await click('Cambiar');
    type('70099887');
    await click('Guardar');

    expect(root.querySelector('[role="alert"]')?.textContent).toContain(TAKEN);
    expect(root.querySelector('form')).not.toBeNull();
  });

  it('se quita, y se puede deshacer', async () => {
    const { fixture, root, updatePatient, click, toasts } = setup();

    await click('Cambiar');
    await click('Quitar teléfono');
    expect(updatePatient).toHaveBeenLastCalledWith('patient-1', { phone: null });
    expect(root.textContent).toContain('Sin teléfono registrado');

    await toasts.undo();
    fixture.detectChanges();
    expect(updatePatient).toHaveBeenLastCalledWith('patient-1', { phone: '+59171234567' });
    expect(root.textContent).toContain('+591 71234567');
  });

  it('si al deshacer el número ya es de otra persona, lo explica', async () => {
    const { updatePatient, click, toasts } = setup();
    await click('Cambiar');
    await click('Quitar teléfono');
    updatePatient.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409, error: { message: TAKEN } })),
    );

    await toasts.undo();

    expect(toasts.current()?.message).toBe(TAKEN);
  });

  it('sin conexión, dice que lo intente de nuevo; dos toques mandan uno', async () => {
    const { fixture, root, updatePatient, click } = setup();
    updatePatient.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    await click('Cambiar');
    const form = root.querySelector('form')!;

    form.dispatchEvent(new Event('submit'));
    form.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(updatePatient).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[role="alert"]')?.textContent).toContain('Intenta de nuevo');
  });
});
