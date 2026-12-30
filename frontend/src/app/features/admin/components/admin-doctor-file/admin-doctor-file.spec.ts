import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AdminDoctorFileComponent } from './admin-doctor-file';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { ToastService } from '../../../../shared/services/toast.service';
import { UNSAVED_CHANGES_MESSAGE } from '../../../../core/guards/unsaved-changes.guard';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { BookingService } from '../../../booking/services/booking.service';
import { FinancesService } from '../../../finances/services/finances.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AdminDoctorDetail } from '../../models/admin-doctor.model';
import { doctorDetail } from '../../testing/admin-doctor.fixtures';


async function setup(extra: Partial<AdminDoctorDetail> = {}) {
  const saved = doctorDetail(extra);
  const service = {
    getById: vi.fn().mockReturnValue(of(saved)),
    update: vi.fn((_id: string, changes: object) => of({ ...saved, ...changes })),
    deactivate: vi.fn().mockReturnValue(of({ ...saved, isActive: false, isBookable: false })),
    reactivate: vi.fn().mockReturnValue(of({ ...saved, isActive: true })),
    getWhatsappAssistant: vi.fn().mockReturnValue(of({ enabled: true, link: null })),
    setWhatsappAssistant: vi.fn((_id: string, enabled: boolean) => of({ enabled, link: null })),
    getAssistantAdminAccess: vi.fn().mockReturnValue(of({ enabled: false })),
    setAssistantAdminAccess: vi.fn((_id: string, enabled: boolean) => of({ enabled })),
  };
  const patients = { getAll: vi.fn().mockReturnValue(of([])) };
  TestBed.configureTestingModule({
    imports: [AdminDoctorFileComponent],
    providers: [
      provideRouter([]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: AdminDoctorsService, useValue: service },
      { provide: PatientsService, useValue: patients },
      { provide: BookingService, useValue: { getDoctors: () => of([]) } },
      { provide: AppointmentsService, useValue: { getAgenda: () => of([]) } },
      { provide: FinancesService, useValue: { listPatients: () => of([]) } },
      { provide: AuthService, useValue: { currentUser: () => ({ id: 'admin-1', role: 'admin' }) } },
    ],
  });
  const fixture = TestBed.createComponent(AdminDoctorFileComponent);
  fixture.componentRef.setInput('doctorId', 'doctor-1');
  const emitted = { changed: vi.fn(), invite: vi.fn(), closed: vi.fn(), tab: vi.fn() };
  fixture.componentInstance.changed.subscribe(emitted.changed);
  fixture.componentInstance.invite.subscribe(emitted.invite);
  fixture.componentInstance.closed.subscribe(emitted.closed);
  fixture.componentInstance.tabChange.subscribe(emitted.tab);
  const settle = async () => {
    fixture.detectChanges();
    await fixture.whenStable();
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };
  await settle();
  const root = fixture.nativeElement as HTMLElement;
  const button = (text: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim().startsWith(text));
  const click = async (target: HTMLElement | null | undefined) => {
    target!.click();
    await settle();
  };
  const type = (selector: string, value: string) => {
    const field = root.querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
  };
  const alert = () => root.querySelector('[role="alert"]')?.textContent;
  return { fixture, service, patients, emitted, settle, root, button, click, type, alert };
}

describe('AdminDoctorFileComponent', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    [{}, 'Visible en la web para reservar'],
    [{ isBookable: false }, 'Oculto en la web'],
    [{ registrationStatus: 'pending' as const }, 'Pendiente de registro'],
    [{ isActive: false }, 'Dado de baja'],
  ])('la tarjeta dice en qué estado está (%o)', async (extra, state) => {
    const { root } = await setup(extra);

    expect(root.querySelector('h1')?.textContent).toContain('Dr. Juan Pérez');
    expect(root.querySelector('app-doctor-card')?.textContent).toContain(state);
    expect(root.querySelector('a[href="/dashboard/agenda?doctor=doctor-1"]')?.textContent).toContain('Ver su agenda');
  });

  it('a quien falta que se registre se le envía la invitación desde aquí', async () => {
    const { button, click, emitted } = await setup({ registrationStatus: 'pending', isBookable: false });

    await click(button('Enviar invitación'));

    expect(emitted.invite).toHaveBeenCalled();
  });

  it('a quien ya se registró se le puede enviar de nuevo (escribió mal su correo)', async () => {
    const { button, click, emitted } = await setup();

    await click(button('Enviar invitación de nuevo'));

    expect(emitted.invite).toHaveBeenCalled();
  });

  it('cambiar un dato manda solo ese dato y avisa a la lista', async () => {
    const { root, click, type, button, service, emitted } = await setup();

    await click(root.querySelector<HTMLElement>('[data-toggle="email"]'));
    type('#email', ' Nuevo@Example.com ');
    await click(button('Guardar'));

    expect(service.update).toHaveBeenCalledWith('doctor-1', { email: 'nuevo@example.com' });
    expect(emitted.changed).toHaveBeenCalledWith(expect.objectContaining({ email: 'nuevo@example.com' }));
  });

  it.each([
    [new HttpErrorResponse({ status: 409, error: { message: 'Ya existe un usuario con ese email' } }), 'Ya hay una cuenta con ese correo'],
    [new HttpErrorResponse({ status: 409, error: { message: 'El doctor está dado de baja' } }), 'vuelve a habilitarlo'],
    [new HttpErrorResponse({ status: 400, error: { message: ['email must be an email'] } }), 'No pudimos guardar el cambio'],
    [new Error('sin red'), 'No pudimos guardar el cambio'],
  ])('si no se guarda, lo dice en la fila con palabras de la pantalla', async (failure, message) => {
    const { root, click, type, button, service, alert } = await setup();
    service.update.mockReturnValue(throwError(() => failure));

    await click(root.querySelector<HTMLElement>('[data-toggle="email"]'));
    type('#email', 'otro@example.com');
    await click(button('Guardar'));

    expect(alert()).toContain(message);
  });

  describe('dar de baja', () => {
    it('pide confirmación; al aceptar deja la ficha solo para leer y lo avisa', async () => {
      const { root, button, click, service, emitted } = await setup();

      await click(root.querySelector<HTMLElement>('[data-action="deactivate"]'));
      expect(service.deactivate).not.toHaveBeenCalled();
      expect(root.textContent).toContain('¿Dar de baja a Dr. Juan Pérez?');
      await click(button('Sí, dar de baja'));

      expect(service.deactivate).toHaveBeenCalledWith('doctor-1');
      expect(emitted.changed).toHaveBeenCalledWith(expect.objectContaining({ isActive: false }));
      expect(TestBed.inject(ToastService).current()?.message).toBe('Doctor dado de baja.');
      expect(root.querySelector('[data-toggle]')).toBeNull();
      expect(root.querySelector('[data-action="deactivate"]')).toBeNull();
    });

    it('«Cancelar» no hace nada', async () => {
      const { root, button, click, service } = await setup();

      await click(root.querySelector<HTMLElement>('[data-action="deactivate"]'));
      await click(button('Cancelar'));

      expect(service.deactivate).not.toHaveBeenCalled();
      expect(root.querySelector('[data-action="deactivate"]')).not.toBeNull();
    });

    it('si falla, lo dice y se puede reintentar', async () => {
      const { root, button, click, service, alert } = await setup();
      service.deactivate.mockReturnValue(throwError(() => new Error('500')));

      await click(root.querySelector<HTMLElement>('[data-action="deactivate"]'));
      await click(button('Sí, dar de baja'));

      expect(alert()).toContain('No pudimos dar de baja al doctor');
      expect(button('Sí, dar de baja')?.disabled).toBe(false);
    });
  });

  it('a un doctor dado de baja se lo vuelve a habilitar', async () => {
    const { button, click, service, alert, root } = await setup({ isActive: false, isBookable: false });
    service.reactivate.mockReturnValueOnce(throwError(() => new Error('500')));

    await click(button('Volver a habilitar'));
    expect(alert()).toContain('No pudimos volver a habilitar al doctor');
    await click(button('Volver a habilitar'));

    expect(TestBed.inject(ToastService).current()?.message).toBe('Doctor habilitado de nuevo.');
    expect(root.querySelector('[data-toggle="email"]')).not.toBeNull();
  });

  it('el asistente por WhatsApp va encima de «Dar de baja», y solo con el doctor habilitado', async () => {
    const { root, service } = await setup();

    const titles = [...root.querySelectorAll('h2')].map((h2) => h2.textContent?.trim());
    expect(titles.indexOf('Asistente por WhatsApp')).toBeGreaterThanOrEqual(0);
    expect(titles.indexOf('Asistente por WhatsApp')).toBeLessThan(titles.indexOf('Dar de baja'));
    expect(service.getWhatsappAssistant).toHaveBeenCalledWith('doctor-1');
  });

  it('a un doctor dado de baja no se le ofrece el asistente por WhatsApp', async () => {
    const { root, service } = await setup({ isActive: false, isBookable: false });

    expect(root.querySelector('app-admin-doctor-whatsapp')).toBeNull();
    expect(service.getWhatsappAssistant).not.toHaveBeenCalled();
  });

  it('el permiso de administrador en el asistente va entre el asistente por WhatsApp y «Dar de baja»', async () => {
    const { root, service } = await setup();

    const titles = [...root.querySelectorAll('h2')].map((h2) => h2.textContent?.trim());
    const at = (title: string) => titles.indexOf(title);
    expect(at('Asistente por WhatsApp')).toBeGreaterThanOrEqual(0);
    expect(at('Permiso de administrador en el asistente')).toBeGreaterThan(at('Asistente por WhatsApp'));
    expect(at('Permiso de administrador en el asistente')).toBeLessThan(at('Dar de baja'));
    expect(service.getAssistantAdminAccess).toHaveBeenCalledWith('doctor-1');
  });

  it('a un doctor dado de baja no se le ofrece el permiso de administrador', async () => {
    const { root, service } = await setup({ isActive: false, isBookable: false });

    expect(root.querySelector('app-admin-doctor-assistant-access')).toBeNull();
    expect(service.getAssistantAdminAccess).not.toHaveBeenCalled();
  });

  it('la pestaña «Pacientes» lista los suyos, solo para mirar', async () => {
    const { fixture, root, settle, click, patients, emitted } = await setup();

    await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')][1]);
    expect(emitted.tab).toHaveBeenCalledWith('patients');
    fixture.componentRef.setInput('tab', 'patients');
    await settle();

    expect(patients.getAll).toHaveBeenLastCalledWith('doctor-1');
    expect(root.querySelector('app-doctor-rows')).toBeNull();
    // El título de la pantalla es el doctor: la lista no trae otro.
    expect(root.querySelectorAll('h1')).toHaveLength(1);
  });

  it('con una fila a medio cambiar, volver y cambiar de pestaña preguntan antes', async () => {
    const { fixture, root, click, type, button, emitted } = await setup();
    const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
    await click(root.querySelector<HTMLElement>('[data-toggle="email"]'));
    type('#email', 'otro@example.com');

    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    await click([...root.querySelectorAll<HTMLElement>('[role="tab"]')][1]);
    await click(button('arrow_back'));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(confirm).toHaveBeenCalledWith(UNSAVED_CHANGES_MESSAGE);
    expect(emitted.tab).not.toHaveBeenCalled();
    expect(emitted.closed).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await click(button('arrow_back'));
    expect(emitted.closed).toHaveBeenCalled();
  });

  it('si la ficha no carga, se puede reintentar', async () => {
    const { fixture, settle, service, button, click, alert, root } = await setup();
    service.getById.mockReturnValueOnce(throwError(() => new Error('500')));
    fixture.componentRef.setInput('doctorId', 'doctor-2');
    await settle();

    expect(alert()).toContain('No pudimos cargar la ficha');
    await click(button('Reintentar'));
    expect(root.querySelector('app-doctor-rows')).not.toBeNull();
  });
});
