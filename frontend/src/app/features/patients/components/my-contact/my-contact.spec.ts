import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { MyContactComponent } from './my-contact';
import { PatientsService } from '../../services/patients.service';
import { AuthService } from '../../../../auth/application/auth.service';
import { ToastService } from '../../../../shared/services/toast.service';
import type { Patient } from '../../models/patient.model';

const PATIENT = { id: 'patient-1', phone: '+59171234567', email: 'maria@correo.com' } as Patient;

function setup(loginEmail: string | null, patient: Partial<Patient> = {}, loginPhone: string | null = null) {
  const setPhone = vi.fn();
  const updateMyContact = vi.fn((data: { phone?: string; email?: string }) =>
    of({ ...PATIENT, ...patient, ...data } as Patient),
  );
  TestBed.configureTestingModule({
    imports: [MyContactComponent],
    providers: [
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: PatientsService, useValue: { updateMyContact } },
      {
        provide: AuthService,
        useValue: { currentUser: signal({ displayName: 'María Quispe', email: loginEmail, loginPhone }), setPhone },
      },
    ],
  });
  const fixture = TestBed.createComponent(MyContactComponent);
  fixture.componentRef.setInput('patient', { ...PATIENT, ...patient });
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  const save = () => root.querySelector<HTMLButtonElement>('.contact__save')!;
  return { fixture, root, updateMyContact, save, setPhone };
}

describe('MyContactComponent', () => {
  describe('entra con su correo', () => {
    it('el correo se ve pero no se edita, con el pedido a la clínica por WhatsApp', () => {
      const { root } = setup('maria@correo.com');

      expect(root.querySelector('#contact-email')).toBeNull();
      expect(root.textContent).toContain('maria@correo.com');
      const ask = [...root.querySelectorAll<HTMLAnchorElement>('.contact__link')][0];
      expect(new URL(ask.href).searchParams.get('text')).toBe(
        'Hola, soy María Quispe. Quiero cambiar el correo con el que entro a mi cuenta.',
      );
      expect(root.querySelector('app-phone-input')).not.toBeNull();
    });

    it('sin cambios no se puede guardar; al cambiar el teléfono guarda solo el teléfono y avisa', async () => {
      const { fixture, updateMyContact, save, setPhone } = setup('maria@correo.com');
      const show = vi.spyOn(TestBed.inject(ToastService), 'show');
      expect(save().disabled).toBe(true);

      const component = fixture.componentInstance as unknown as {
        onPhoneChanged: (e: { e164: string; valid: boolean }) => void;
      };
      component.onPhoneChanged({ e164: '+59170000001', valid: true });
      fixture.detectChanges();
      expect(save().disabled).toBe(false);
      save().click();
      await fixture.whenStable();

      expect(updateMyContact).toHaveBeenCalledWith({ phone: '+59170000001' });
      expect(show).toHaveBeenCalledWith('Tus datos quedaron guardados.');
      // El recordatorio de Inicio se entera sin recargar.
      expect(setPhone).toHaveBeenCalledWith('+59170000001');
      fixture.detectChanges();
      expect(save().disabled).toBe(true);
    });

    it('un teléfono incompleto no se manda', async () => {
      const { fixture, root, updateMyContact, save } = setup('maria@correo.com');
      const component = fixture.componentInstance as unknown as {
        onPhoneChanged: (e: { e164: string; valid: boolean }) => void;
      };
      component.onPhoneChanged({ e164: '+591700', valid: false });
      fixture.detectChanges();
      save().click();
      fixture.detectChanges();

      expect(updateMyContact).not.toHaveBeenCalled();
      expect(root.querySelector('.contact__error')?.textContent).toContain('el número no está completo');
    });
  });

  describe('entra con su teléfono', () => {
    it('el teléfono se ve pero no se edita; el correo sí', async () => {
      const { fixture, root, updateMyContact, save } = setup(null, { email: null });

      expect(root.querySelector('app-phone-input')).toBeNull();
      expect(root.textContent).toContain('+591 71234567');
      const input = root.querySelector<HTMLInputElement>('#contact-email')!;
      input.value = '  Maria@Correo.com ';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      save().click();
      await fixture.whenStable();

      expect(updateMyContact).toHaveBeenCalledWith({ email: 'maria@correo.com' });
    });

    it('si su ficha no tiene teléfono, puede guardar aquel con el que entra', async () => {
      const { fixture, root, updateMyContact, save } = setup(null, { phone: null, email: null }, '+59170000009');

      expect(root.textContent).toContain('+591 70000009');
      expect(save().disabled).toBe(false);
      save().click();
      await fixture.whenStable();

      expect(updateMyContact).toHaveBeenCalledWith({ phone: '+59170000009' });
    });

    it('un correo mal escrito se marca y no se manda', () => {
      const { fixture, root, updateMyContact, save } = setup(null, { email: null });
      const input = root.querySelector<HTMLInputElement>('#contact-email')!;
      input.value = 'maria@';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      save().click();
      fixture.detectChanges();

      expect(updateMyContact).not.toHaveBeenCalled();
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(root.querySelector('#contact-email-error')?.textContent).toContain('Revisa el correo');
    });

    it('si la API lo rechaza (correo en uso) muestra su motivo', async () => {
      const { fixture, root, updateMyContact, save } = setup(null, { email: null });
      updateMyContact.mockReturnValue(
        throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'Ese correo ya está en uso en otra cuenta.' } })),
      );
      const input = root.querySelector<HTMLInputElement>('#contact-email')!;
      input.value = 'otra@correo.com';
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      save().click();
      await fixture.whenStable();
      fixture.detectChanges();

      expect(root.querySelector('.contact__error')?.textContent).toContain('Ese correo ya está en uso en otra cuenta.');
    });
  });
});
