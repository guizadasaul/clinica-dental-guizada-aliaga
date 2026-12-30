import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FinancesService } from '../../../finances/services/finances.service';
import { ChatActionEvents } from '../../../chatbot/services/chat-action-events.service';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { PatientsListComponent } from './patients-list';
import { PatientsService } from '../../services/patients.service';
import { BookingService } from '../../../booking/services/booking.service';
import { AuthService } from '../../../../auth/application/auth.service';
import { PasswordResetLinkService } from '../../../../auth/application/password-reset-link.service';
import { HttpErrorResponse } from '@angular/common/http';
import type { PatientWithUser } from '../../models/patient.model';
import type { Doctor } from '../../../booking/models/booking.model';
import type { AuthenticatedUser } from '../../../../auth/models/authenticated-user.model';

const DOCTOR_A: Doctor = {
  id: 'doctor-a',
  displayName: 'Dr. Ariel',
  specialty: null,
  bio: null,
  photoUrl: null,
  displayOrder: 0,
  isBookable: true,
  phone: null,
};
const DOCTOR_B: Doctor = { ...DOCTOR_A, id: 'doctor-b', displayName: 'Dra. Marylu' };

function fakePatientWithUser(overrides: Partial<PatientWithUser> = {}): PatientWithUser {
  return {
    userId: 'user-1',
    displayName: 'Juana Perez',
    email: 'juana@example.com',
    phone: '70011122',
    createdAt: new Date().toISOString(),
    dentalExamsCount: 1,
    hasAccount: true,
    patient: {
      id: 'patient-1',
      userId: 'user-1',
      firstName: 'Juana',
      lastNamePaternal: 'Perez',
      lastNameMaternal: null,
      birthDate: '1990-01-01',
      birthPlace: null,
      sex: null,
      occupation: null,
      address: null,
      zona: null,
      ciudad: null,
      phone: '70011122',
      emergencyContactFirstName: null,
      emergencyContactLastName: null,
      emergencyContactPhone: null,
      emergencyContactRelationship: null,
      consultationReason: null,
      lastDentistVisit: null,
      lastVisitTreatment: null,
      familyHistory: null,
      documentType: null,
      dni: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      assignedDoctorId: 'doctor-a',
    },
    ...overrides,
  };
}

function createAuthServiceStub(user: Partial<AuthenticatedUser> | null = { id: 'doctor-a' }) {
  return {
    currentUser: signal(
      user
        ? {
            uid: 'auth-uid',
            id: null,
            email: null,
            displayName: null,
            photoURL: null,
            role: 'odontologist',
            ...user,
          }
        : null,
    ),
  };
}

function setup(
  patients: PatientWithUser[] = [fakePatientWithUser()],
  doctors: Doctor[] = [DOCTOR_A, DOCTOR_B],
  authService = createAuthServiceStub(),
  balances: { patientId: string; balance: number }[] = [],
) {
  const patientsService = {
    getAll: vi.fn().mockReturnValue(of(patients)),
    deletePatient: vi.fn().mockReturnValue(of(undefined)),
  };
  const bookingService = { getDoctors: vi.fn().mockReturnValue(of(doctors)) };
  const resetLinks = {
    createLink: vi.fn().mockReturnValue(of({ whatsappUrl: 'https://wa.me/59170011122?text=x' })),
  };
  const financesService = { listPatients: vi.fn().mockReturnValue(of(balances)) };
  TestBed.configureTestingModule({
    imports: [PatientsListComponent],
    providers: [
      provideRouter([]),
      { provide: FinancesService, useValue: financesService },
      { provide: PatientsService, useValue: patientsService },
      { provide: BookingService, useValue: bookingService },
      { provide: AuthService, useValue: authService },
      { provide: PasswordResetLinkService, useValue: resetLinks },
    ],
  });
  const fixture = TestBed.createComponent(PatientsListComponent);
  return { fixture, patientsService, bookingService, resetLinks, financesService };
}

function el<T extends Element>(fixture: ReturnType<typeof setup>['fixture'], selector: string): T {
  return (fixture.nativeElement as HTMLElement).querySelector(selector) as T;
}

async function settle(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('PatientsListComponent', () => {
  it('shows the assigned doctor name resolved from GET /public/doctors', async () => {
    const { fixture } = setup();
    await settle(fixture);

    expect(el(fixture, '.patients-list__cell:nth-child(3)')?.textContent).toContain('Dr. Ariel');
  });

  it('shows "Sin asignar" when the patient has no assigned doctor', async () => {
    const { fixture } = setup([
      fakePatientWithUser({
        patient: { ...fakePatientWithUser().patient!, assignedDoctorId: null },
      }),
    ]);
    await settle(fixture);

    expect(el(fixture, '.patients-list__cell:nth-child(3)')?.textContent).toContain('Sin asignar');
  });

  it('loads all patients by default (visibilidad compartida)', async () => {
    const { fixture, patientsService } = setup();
    await settle(fixture);

    expect(patientsService.getAll).toHaveBeenCalledWith(undefined);
  });

  it('toggling "Los míos" reloads scoped to the authenticated doctor id', async () => {
    const { fixture, patientsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.patients-list__owner-btn:last-child').click();
    await settle(fixture);

    expect(patientsService.getAll).toHaveBeenLastCalledWith('doctor-a');
  });

  it('toggling back to "Todos" reloads without a doctorId filter', async () => {
    const { fixture, patientsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.patients-list__owner-btn:last-child').click();
    await settle(fixture);
    el<HTMLButtonElement>(fixture, '.patients-list__owner-btn:first-child').click();
    await settle(fixture);

    expect(patientsService.getAll).toHaveBeenLastCalledWith(undefined);
  });

  it('el menú ⋮ queda solo para lo raro: lo del paciente está en su ficha', async () => {
    const { fixture } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.patients-list__menu-trigger').click();
    await settle(fixture);
    const items = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.patients-list__menu-item')];
    expect(items.map((i) => i.textContent?.trim())).toEqual([
      expect.stringContaining('Link para nueva contraseña'),
      expect.stringContaining('Enviar registro de nuevo'),
      expect.stringContaining('Eliminar paciente'),
    ]);
    expect(items[1].getAttribute('href')).toBe('/dashboard/pacientes/patient-1/registro');
  });

  it('el nombre lleva a la ficha y el teléfono se puede tocar para llamar', async () => {
    const { fixture } = setup();
    await settle(fixture);

    expect(el<HTMLAnchorElement>(fixture, '.patients-list__name-link').getAttribute('href')).toBe('/dashboard/pacientes/patient-1');
    expect(el<HTMLAnchorElement>(fixture, '.patients-list__phone').getAttribute('href')).toBe('tel:+59170011122');
  });

  it('muestra cuánto debe cada paciente, o que está al día', async () => {
    const { fixture } = setup(
      [fakePatientWithUser(), fakePatientWithUser({ userId: 'user-2', patient: { ...fakePatientWithUser().patient!, id: 'patient-2' } })],
      undefined,
      undefined,
      [{ patientId: 'patient-1', balance: 150 }],
    );
    await settle(fixture);

    const cells = [...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-label="Saldo"]')].map((c) => c.textContent?.trim());
    expect(cells).toEqual(['Debe Bs. 150.00', 'Al día']);
  });

  describe('cuando el asistente cambia algo desde el chat', () => {
    const balanceCells = (fixture: ReturnType<typeof setup>['fixture']) =>
      [...(fixture.nativeElement as HTMLElement).querySelectorAll('[data-label="Saldo"]')].map((c) =>
        c.textContent?.trim(),
      );

    it.each(['qr_charge_paid', 'treatment_record', 'quote_item_add'])(
      '%s: actualiza lo que debe cada uno sin volver a cargar la lista',
      async (kind) => {
        const { fixture, financesService, patientsService } = setup(undefined, undefined, undefined, [
          { patientId: 'patient-1', balance: 150 },
        ]);
        await settle(fixture);
        patientsService.getAll.mockClear();
        financesService.listPatients.mockReturnValue(of([{ patientId: 'patient-1', balance: 0 }]));

        TestBed.inject(ChatActionEvents).notifySettled(kind);
        await settle(fixture);

        expect(financesService.listPatients).toHaveBeenCalledTimes(2);
        expect(balanceCells(fixture)).toEqual(['Al día']);
        expect(patientsService.getAll).not.toHaveBeenCalled();
      },
    );

    it('lo que no cambia las cuentas (una cita) no vuelve a pedir los saldos', async () => {
      const { fixture, financesService } = setup();
      await settle(fixture);

      TestBed.inject(ChatActionEvents).notifySettled('appointment_create');
      await settle(fixture);

      expect(financesService.listPatients).toHaveBeenCalledTimes(1);
    });

    it('en modo solo lectura (el administrador viendo a un doctor) no pide saldos', async () => {
      const { fixture, financesService } = setup();
      fixture.componentRef.setInput('readOnly', true);
      await settle(fixture);

      TestBed.inject(ChatActionEvents).notifySettled('qr_charge_paid');
      await settle(fixture);

      expect(financesService.listPatients).not.toHaveBeenCalled();
    });
  });
});

describe('PatientsListComponent — Nuevo paciente (CLI-171)', () => {
  it('el botón "Nuevo paciente" emite newPatient, para alguien que llegó sin reserva', async () => {
    const { fixture } = setup();
    let emitted = 0;
    fixture.componentInstance.newPatient.subscribe(() => emitted++);
    fixture.detectChanges();
    await fixture.whenStable();

    el<HTMLButtonElement>(fixture, '.patients-list__new-btn').click();

    expect(emitted).toBe(1);
  });

  it('también está con la lista vacía: ahí es justo cuando más hace falta', async () => {
    const { fixture } = setup([]);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el(fixture, '.patients-list__new-btn')).not.toBeNull();
  });

  it('en modo solo lectura (admin viendo a un doctor) no aparece', async () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('readOnly', true);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(el(fixture, '.patients-list__new-btn')).toBeNull();
  });
});

describe('PatientsListComponent — búsqueda, acciones y menú', () => {
  function type(fixture: ReturnType<typeof setup>['fixture'], value: string): void {
    const search = el<HTMLInputElement>(fixture, '.patients-list__search');
    search.value = value;
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function rows(fixture: ReturnType<typeof setup>['fixture']): HTMLElement[] {
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.patients-list__row')];
  }

  function rowButton(fixture: ReturnType<typeof setup>['fixture'], label: string): HTMLButtonElement {
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.patients-list__btn')].find(
      (b) => b.textContent?.includes(label),
    )!;
  }

  const WITH_MATERNAL = fakePatientWithUser({
    userId: 'user-2',
    patient: { ...fakePatientWithUser().patient!, id: 'patient-2', firstName: 'Luis', lastNameMaternal: 'Rojas', phone: '79999999' },
  });
  const WITHOUT_RECORD = fakePatientWithUser({ userId: 'user-3', patient: null, displayName: null, phone: null });

  it('busca por nombre completo o por teléfono, sin importar mayúsculas', async () => {
    const { fixture } = setup([fakePatientWithUser(), WITH_MATERNAL]);
    await settle(fixture);

    type(fixture, '  ROJAS ');
    expect(rows(fixture)).toHaveLength(1);
    expect(rows(fixture)[0].textContent).toContain('Luis Perez Rojas');

    type(fixture, '7001');
    expect(rows(fixture)[0].textContent).toContain('Juana');

    type(fixture, 'nadie');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No se encontraron pacientes');
  });

  it('sin pacientes muestra el estado vacío', async () => {
    const { fixture } = setup([]);
    await settle(fixture);

    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No hay pacientes registrados aún');
  });

  it('un usuario sin ficha aparece como "Sin nombre", sin teléfono, y se le puede crear la ficha', async () => {
    const { fixture } = setup([WITHOUT_RECORD]);
    await settle(fixture);
    const started: string[] = [];
    fixture.componentInstance.startWizard.subscribe((id) => started.push(id));

    expect(rows(fixture)[0].textContent).toContain('Sin nombre');
    expect(rows(fixture)[0].textContent).toContain('—');
    rowButton(fixture, 'Registrar').click();

    expect(started).toEqual(['user-3']);
  });

  it('sin diagnóstico, la acción de la fila es registrarlo', async () => {
    const patient = fakePatientWithUser({ dentalExamsCount: 0, hasAccount: false });
    const { fixture } = setup([patient]);
    await settle(fixture);
    const diagnosed: unknown[] = [];
    fixture.componentInstance.registerDiagnosis.subscribe((p) => diagnosed.push(p));

    rowButton(fixture, 'Registrar diagnóstico').click();

    expect(diagnosed).toEqual([patient.patient]);
    expect(rowButton(fixture, 'Tratamiento')).toBeUndefined();
  });

  it('con diagnóstico, la acción de la fila es el tratamiento, y al lado está la ficha', async () => {
    const { fixture } = setup();
    await settle(fixture);
    const events: string[] = [];
    fixture.componentInstance.registerTreatment.subscribe((id) => events.push(`tratamiento:${id}`));

    rowButton(fixture, 'Tratamiento').click();

    expect(events).toEqual(['tratamiento:patient-1']);
    expect(rowButton(fixture, 'Ficha').getAttribute('href')).toBe('/dashboard/pacientes/patient-1');
  });

  it('en modo solo lectura no muestra acciones', async () => {
    const { fixture } = setup();
    fixture.componentRef.setInput('readOnly', true);
    await settle(fixture);

    expect((fixture.nativeElement as HTMLElement).querySelector('.patients-list__btn')).toBeNull();
  });

  it('con un doctor forzado (panel de admin) lista solo sus pacientes', async () => {
    const { fixture, patientsService } = setup();
    fixture.componentRef.setInput('forcedDoctorId', 'doctor-b');
    await settle(fixture);

    expect(patientsService.getAll).toHaveBeenLastCalledWith('doctor-b');
    // La pantalla ya tiene su título (el doctor): aquí solo va cuántos son.
    expect(fixture.nativeElement.querySelector('h1')).toBeNull();
    expect(fixture.nativeElement.querySelector('.patients-list__count')?.textContent).toMatch(/^\d+ pacientes?$/);
  });

  it('si los doctores no cargan, los pacientes quedan "Sin asignar"', async () => {
    const { fixture, bookingService } = setup();
    bookingService.getDoctors.mockReturnValue(throwError(() => new Error('500')));
    await settle(fixture);

    expect(rows(fixture)[0].textContent).toContain('Sin asignar');
  });

  // CLI-184: eliminar un paciente (baja lógica).
  describe('eliminar paciente (CLI-184)', () => {
    function menuItems(fixture: ReturnType<typeof setup>['fixture']): HTMLElement[] {
      return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.patients-list__menu-item')];
    }

    async function openDialog(patients: PatientWithUser[] = [fakePatientWithUser()]) {
      const context = setup(patients);
      await settle(context.fixture);
      el<HTMLButtonElement>(context.fixture, '.patients-list__menu-trigger').click();
      await settle(context.fixture);
      menuItems(context.fixture).find((i) => i.textContent?.includes('Eliminar paciente'))!.click();
      await settle(context.fixture);
      return context;
    }

    function typeWord(fixture: ReturnType<typeof setup>['fixture'], value: string): void {
      const input = el<HTMLInputElement>(fixture, '#delete-modal-confirm');
      input.value = value;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    }

    const confirmButton = (fixture: ReturnType<typeof setup>['fixture']) =>
      el<HTMLButtonElement>(fixture, '.delete-modal__btn--danger');

    it('todas las filas tienen el menú ⋮, también una persona sin ficha (solo eliminar)', async () => {
      const { fixture } = setup([
        fakePatientWithUser(),
        fakePatientWithUser({ userId: 'user-3', patient: null, displayName: null }),
      ]);
      await settle(fixture);

      const triggers = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.patients-list__menu-trigger');
      expect(triggers).toHaveLength(2);
      triggers[1].click();
      await settle(fixture);
      expect(menuItems(fixture).map((i) => i.textContent?.trim())).toEqual([expect.stringContaining('Eliminar paciente')]);
    });

    it('en modo solo lectura (panel de admin) no hay menú ni opción de eliminar', async () => {
      const { fixture } = setup();
      fixture.componentRef.setInput('readOnly', true);
      await settle(fixture);

      expect(el(fixture, '.patients-list__menu-trigger')).toBeNull();
    });

    it('abre la alerta con el nombre del paciente y cierra el menú', async () => {
      const { fixture } = await openDialog();

      expect(el(fixture, '.patients-list__menu')).toBeNull();
      expect(el(fixture, '.delete-modal__text')?.textContent).toContain('Juana Perez');
      expect(confirmButton(fixture).disabled).toBe(true);
    });

    it('nombra al paciente con el nombre de la ficha, no con el de la cuenta', async () => {
      const { fixture } = await openDialog([fakePatientWithUser({ displayName: 'Saul Ariel Guizada Aliaga' })]);

      const text = el(fixture, '.delete-modal__text')?.textContent ?? '';
      expect(text).toContain('Juana Perez');
      expect(text).not.toContain('Saul Ariel');
    });

    it('solo se habilita al escribir "eliminar" (sin importar mayúsculas ni espacios)', async () => {
      const { fixture } = await openDialog();

      typeWord(fixture, 'elimin');
      expect(confirmButton(fixture).disabled).toBe(true);
      typeWord(fixture, '  ELIMINAR ');
      expect(confirmButton(fixture).disabled).toBe(false);
    });

    it('al confirmar da de baja al paciente, cierra la alerta y recarga la lista', async () => {
      const { fixture, patientsService } = await openDialog();
      typeWord(fixture, 'eliminar');

      el<HTMLFormElement>(fixture, '.delete-modal form').dispatchEvent(new Event('submit'));
      await settle(fixture);

      expect(patientsService.deletePatient).toHaveBeenCalledWith('user-1');
      expect(patientsService.getAll).toHaveBeenCalledTimes(2);
      expect(el(fixture, '.delete-modal')).toBeNull();
    });

    it('sin escribir la palabra no elimina aunque se envíe el formulario', async () => {
      const { fixture, patientsService } = await openDialog();

      el<HTMLFormElement>(fixture, '.delete-modal form').dispatchEvent(new Event('submit'));
      await settle(fixture);

      expect(patientsService.deletePatient).not.toHaveBeenCalled();
    });

    it('si la API rechaza la baja (citas, saldo) muestra el motivo y deja la alerta abierta', async () => {
      const { fixture, patientsService } = await openDialog();
      patientsService.deletePatient.mockReturnValue(
        throwError(() => ({ error: { message: 'No se puede eliminar a Juana Perez: tiene 1 cita pendiente.' } })),
      );
      typeWord(fixture, 'eliminar');

      el<HTMLFormElement>(fixture, '.delete-modal form').dispatchEvent(new Event('submit'));
      await settle(fixture);

      expect(el(fixture, '.delete-modal__error')?.textContent).toContain('tiene 1 cita pendiente');
      expect(patientsService.getAll).toHaveBeenCalledTimes(1);
    });

    it('un error sin mensaje usable muestra uno genérico', async () => {
      const { fixture, patientsService } = await openDialog();
      patientsService.deletePatient.mockReturnValue(throwError(() => new Error('red')));
      typeWord(fixture, 'eliminar');

      el<HTMLFormElement>(fixture, '.delete-modal form').dispatchEvent(new Event('submit'));
      await settle(fixture);

      expect(el(fixture, '.delete-modal__error')?.textContent).toContain('No se pudo eliminar');
    });

    it('"Cancelar", Escape y el fondo cierran la alerta sin eliminar', async () => {
      const { fixture, patientsService } = await openDialog();

      el<HTMLButtonElement>(fixture, '.delete-modal__btn--ghost').click();
      await settle(fixture);
      expect(el(fixture, '.delete-modal')).toBeNull();

      el<HTMLButtonElement>(fixture, '.patients-list__menu-trigger').click();
      await settle(fixture);
      menuItems(fixture).at(-1)!.click();
      await settle(fixture);
      el<HTMLElement>(fixture, '.delete-modal').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await settle(fixture);
      expect(el(fixture, '.delete-modal')).toBeNull();

      el<HTMLButtonElement>(fixture, '.patients-list__menu-trigger').click();
      await settle(fixture);
      menuItems(fixture).at(-1)!.click();
      await settle(fixture);
      el<HTMLElement>(fixture, '.delete-modal').click();
      await settle(fixture);
      expect(el(fixture, '.delete-modal')).toBeNull();
      expect(patientsService.deletePatient).not.toHaveBeenCalled();
    });
  });

  describe('menú ⋮', () => {
    async function openMenu() {
      const context = setup();
      await settle(context.fixture);
      const trigger = el<HTMLButtonElement>(context.fixture, '.patients-list__menu-trigger');
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({ bottom: 100, right: 900 } as DOMRect);
      Object.defineProperty(window, 'innerWidth', { value: 1000, configurable: true });
      trigger.click();
      context.fixture.detectChanges();
      return { ...context, trigger };
    }

    it('se abre debajo del botón, alineado a su borde derecho', async () => {
      const { fixture } = await openMenu();

      const menu = el<HTMLElement>(fixture, '.patients-list__menu');
      expect(menu.style.top).toBe('108px');
      expect(menu.style.right).toBe('100px');
    });

    it('cerca del borde de abajo se abre hacia arriba, para que no quede fuera de la pantalla (CLI-249)', async () => {
      const context = setup();
      await settle(context.fixture);
      const trigger = el<HTMLButtonElement>(context.fixture, '.patients-list__menu-trigger');
      vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
        top: 660,
        bottom: 704,
        right: 380,
      } as DOMRect);
      Object.defineProperty(window, 'innerWidth', { value: 390, configurable: true });
      Object.defineProperty(window, 'innerHeight', { value: 760, configurable: true });

      trigger.click();
      context.fixture.detectChanges();

      const menu = el<HTMLElement>(context.fixture, '.patients-list__menu');
      expect(menu.style.top).toBe('');
      expect(menu.style.bottom).toBe('108px');
      expect(menu.style.right).toBe('10px');
    });

    it('el mismo botón lo cierra', async () => {
      const { fixture, trigger } = await openMenu();

      trigger.click();
      fixture.detectChanges();

      expect(el(fixture, '.patients-list__menu')).toBeNull();
    });

    it('se cierra al hacer click afuera o al scrollear, no al hacer click adentro', async () => {
      const { fixture } = await openMenu();

      el(fixture, '.patients-list__menu-wrap').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      fixture.detectChanges();
      expect(el(fixture, '.patients-list__menu')).not.toBeNull();

      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      fixture.detectChanges();
      expect(el(fixture, '.patients-list__menu')).toBeNull();

      el<HTMLButtonElement>(fixture, '.patients-list__menu-trigger').click();
      fixture.detectChanges();
      window.dispatchEvent(new Event('scroll'));
      fixture.detectChanges();
      expect(el(fixture, '.patients-list__menu')).toBeNull();
    });

    it('scrollear sin menú abierto no hace nada', async () => {
      const { fixture } = setup();
      await settle(fixture);

      window.dispatchEvent(new Event('scroll'));

      expect(el(fixture, '.patients-list__menu')).toBeNull();
    });
  });
});

describe('PatientsListComponent — link para nueva contraseña (CLI-244)', () => {
  async function openMenu(patient: PatientWithUser = fakePatientWithUser()) {
    const context = setup([patient]);
    await settle(context.fixture);
    el<HTMLButtonElement>(context.fixture, '.patients-list__menu-trigger').click();
    await settle(context.fixture);
    return context;
  }

  function resetItem(fixture: ReturnType<typeof setup>['fixture']): HTMLButtonElement | undefined {
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.patients-list__menu-item')].find(
      (i) => i.textContent?.includes('Link para nueva contraseña'),
    );
  }

  it('arma el link y abre WhatsApp con el mensaje', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { fixture, resetLinks } = await openMenu();

    resetItem(fixture)!.click();
    await settle(fixture);

    expect(resetLinks.createLink).toHaveBeenCalledWith('patient-1');
    expect(open).toHaveBeenCalledWith('https://wa.me/59170011122?text=x', '_blank');
    expect(el(fixture, '.patients-list__menu')).toBeNull();
    expect(el(fixture, '.patients-list__alert')).toBeNull();
    open.mockRestore();
  });

  it('no aparece si el paciente todavía no tiene cuenta', async () => {
    const { fixture } = await openMenu(fakePatientWithUser({ hasAccount: false }));

    expect(resetItem(fixture)).toBeUndefined();
  });

  it('sin teléfono en la ficha queda deshabilitado y dice por qué', async () => {
    const base = fakePatientWithUser();
    const { fixture } = await openMenu({ ...base, patient: { ...base.patient!, phone: null } });

    expect(resetItem(fixture)!.disabled).toBe(true);
    expect(el(fixture, '#menu-reset-hint-user-1')?.textContent).toContain('Carga su teléfono');
  });

  it('un 409 muestra el motivo que da el backend', async () => {
    const { fixture, resetLinks } = await openMenu();
    resetLinks.createLink.mockReturnValue(
      throwError(
        () => new HttpErrorResponse({ status: 409, error: { message: 'El paciente todavía no tiene una cuenta.' } }),
      ),
    );

    resetItem(fixture)!.click();
    await settle(fixture);

    expect(el(fixture, '.patients-list__alert')?.textContent).toContain('todavía no tiene una cuenta');
  });

  it('otro error muestra un mensaje genérico', async () => {
    const { fixture, resetLinks } = await openMenu();
    resetLinks.createLink.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 500 })));

    resetItem(fixture)!.click();
    await settle(fixture);

    expect(el(fixture, '.patients-list__alert')?.textContent).toContain('No pudimos preparar el link');
  });
});

describe('PatientsListComponent — paginación (CLI-204)', () => {
  const many = Array.from({ length: 23 }, (_, i) =>
    fakePatientWithUser({
      userId: `user-${i}`,
      patient: {
        ...fakePatientWithUser().patient!,
        id: `patient-${i}`,
        firstName: `Paciente${String(i + 1).padStart(2, '0')}`,
      },
    }),
  );

  const root = (fixture: ReturnType<typeof setup>['fixture']) => fixture.nativeElement as HTMLElement;
  const rowCount = (fixture: ReturnType<typeof setup>['fixture']) =>
    root(fixture).querySelectorAll('.patients-list__row').length;
  const click = (fixture: ReturnType<typeof setup>['fixture'], label: string) => {
    root(fixture).querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click();
    fixture.detectChanges();
  };

  it('muestra como máximo 10 por página y recorre las páginas', async () => {
    const { fixture } = setup(many);
    await settle(fixture);

    expect(rowCount(fixture)).toBe(10);
    expect(root(fixture).textContent).toContain('Página 1 de 3');
    expect(root(fixture).textContent).toContain('Paciente01');

    click(fixture, 'Página siguiente');
    click(fixture, 'Página siguiente');
    expect(rowCount(fixture)).toBe(3);
    expect(root(fixture).textContent).toContain('Paciente21');

    click(fixture, 'Página anterior');
    expect(rowCount(fixture)).toBe(10);
  });

  it('el subtítulo cuenta todos los pacientes, no solo los de la página', async () => {
    const { fixture } = setup(many);
    await settle(fixture);

    expect(root(fixture).textContent).toContain('23 pacientes');
  });

  it('con 10 o menos no muestra la paginación', async () => {
    const { fixture } = setup(many.slice(0, 10));
    await settle(fixture);

    expect(root(fixture).querySelector('.pagination')).toBeNull();
  });

  it('al buscar vuelve a la página 1', async () => {
    const { fixture } = setup(many);
    await settle(fixture);
    click(fixture, 'Página siguiente');

    const search = el<HTMLInputElement>(fixture, '.patients-list__search');
    search.value = 'Paciente';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(root(fixture).textContent).toContain('Página 1 de 3');
  });
});
