import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { HttpErrorResponse } from '@angular/common/http';
import { provideTranslateService } from '@ngx-translate/core';
import { By } from '@angular/platform-browser';
import { provideRouter, Router } from '@angular/router';
import { FinancesService } from '../../../finances/services/finances.service';
import { AdminDoctorsComponent } from './admin-doctors';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { AdminDoctorsService } from '../../services/admin-doctors.service';
import { BookingService } from '../../../booking/services/booking.service';
import { AppointmentsService } from '../../../appointments/services/appointments.service';
import { PatientsService } from '../../../patients/services/patients.service';
import { AuthService } from '../../../../auth/application/auth.service';
import type { AdminDoctorDetail, AdminDoctorSummary } from '../../models/admin-doctor.model';
import type { Doctor } from '../../../booking/models/booking.model';
import type { PatientWithUser } from '../../../patients/models/patient.model';

const DOCTOR_SUMMARY: AdminDoctorSummary = {
  id: 'doctor-1',
  displayName: 'Juan Perez',
  firstName: 'Juan',
  lastNamePaternal: 'Perez',
  lastNameMaternal: null,
  registrationStatus: 'active',
  email: 'juan@example.com',
  phone: '+59170011122',
  specialty: 'Ortodoncia',
  photoUrl: null,
  displayOrder: 0,
  isBookable: true,
  isActive: true,
  color: '#2563eb',
};

const DOCTOR_DETAIL: AdminDoctorDetail = {
  ...DOCTOR_SUMMARY,
  bio: null,
  scheduleBlocks: [{ weekday: 1, start: '09:00', end: '12:00' }],
};

const PICKER_DOCTOR: Doctor = {
  id: 'doctor-1',
  displayName: 'Juan Perez',
  specialty: 'Ortodoncia',
  bio: null,
  photoUrl: null,
  displayOrder: 0,
  isBookable: true,
  phone: null,
};

const PATIENT_WITH_USER: PatientWithUser = {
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
    assignedDoctorId: 'doctor-1',
  },
};

function setup(
  doctors: AdminDoctorSummary[] = [DOCTOR_SUMMARY],
  pickerDoctors: Doctor[] = [PICKER_DOCTOR],
  patients: PatientWithUser[] = [],
) {
  const adminDoctorsService = {
    getAll: vi.fn().mockReturnValue(of(doctors)),
    getById: vi.fn().mockReturnValue(of(DOCTOR_DETAIL)),
    create: vi.fn().mockReturnValue(of({ doctor: DOCTOR_DETAIL })),
    update: vi.fn().mockReturnValue(of(DOCTOR_DETAIL)),
    deactivate: vi.fn().mockReturnValue(of({ ...DOCTOR_DETAIL, isActive: false, isBookable: false })),
    reactivate: vi.fn().mockReturnValue(of(DOCTOR_DETAIL)),
    createInvite: vi.fn().mockReturnValue(of({})),
  };
  const bookingService = { getDoctors: vi.fn().mockReturnValue(of(pickerDoctors)) };
  const appointmentsService = { getAgenda: vi.fn().mockReturnValue(of([])) };
  const patientsService = { getAll: vi.fn().mockReturnValue(of(patients)) };
  const authService = {
    currentUser: signal({
      uid: 'auth-uid',
      id: 'admin-1',
      email: null,
      displayName: null,
      photoURL: null,
      role: 'admin',
    }),
  };
  TestBed.configureTestingModule({
    imports: [AdminDoctorsComponent],
    providers: [
      provideRouter([]),
      { provide: FinancesService, useValue: { listPatients: () => of([]) } },
      { provide: AdminDoctorsService, useValue: adminDoctorsService },
      { provide: BookingService, useValue: bookingService },
      { provide: AppointmentsService, useValue: appointmentsService },
      { provide: PatientsService, useValue: patientsService },
      { provide: AuthService, useValue: authService },
      provideTranslateService({ defaultLanguage: 'es' }),
    ],
  });
  const fixture = TestBed.createComponent(AdminDoctorsComponent);
  return { fixture, adminDoctorsService, bookingService, appointmentsService, patientsService };
}

function el<T extends Element>(fixture: ReturnType<typeof setup>['fixture'], selector: string): T {
  return (fixture.nativeElement as HTMLElement).querySelector(selector) as T;
}

function allEls<T extends Element>(fixture: ReturnType<typeof setup>['fixture'], selector: string): T[] {
  return Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(selector));
}

async function settle(fixture: ReturnType<typeof setup>['fixture']): Promise<void> {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

function fillInput(fixture: ReturnType<typeof setup>['fixture'], selector: string, value: string): void {
  const input = el<HTMLInputElement>(fixture, selector);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

function fillCreateNames(fixture: ReturnType<typeof setup>['fixture']): void {
  fillInput(fixture, '#admin-doctor-first-name', 'maria');
  fillInput(fixture, '#admin-doctor-last-name-paternal', 'LOPEZ');
  fillInput(fixture, '#admin-doctor-last-name-maternal', 'gomez');
}

function submitForm(fixture: ReturnType<typeof setup>['fixture']): void {
  el<HTMLFormElement>(fixture, '.admin-doctors__form').dispatchEvent(new Event('submit'));
}

describe('AdminDoctorsComponent', () => {
  it('loads and lists doctors from GET /admin/doctors on init', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    expect(adminDoctorsService.getAll).toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__table')?.textContent).toContain('Juan Perez');
    expect(el(fixture, '.admin-doctors__table')?.textContent).toContain('Ortodoncia');
  });

  it('shows the empty state when there are no doctors', async () => {
    const { fixture } = setup([]);
    await settle(fixture);

    expect(el(fixture, '.admin-doctors__empty')).toBeTruthy();
  });

  it('shows an "Activo" badge for an active/bookable doctor and "Dado de baja" otherwise', async () => {
    const { fixture } = setup([
      DOCTOR_SUMMARY,
      { ...DOCTOR_SUMMARY, id: 'doctor-2', isActive: false, isBookable: false },
    ]);
    await settle(fixture);

    const badges = allEls(fixture, '.admin-doctors__badge');
    expect(badges[0]?.textContent).toContain('Activo');
    expect(badges[1]?.textContent).toContain('Dado de baja');
  });

  it('opens the create form and does not submit while the required fields are invalid', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);

    expect(el(fixture, '.admin-doctors__form')).toBeTruthy();

    submitForm(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).not.toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__field-error')).toBeTruthy();
  });

  it('submits the create form with the entered data and then opens the "Enviar invitación" step for the new doctor', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);

    const nameInput = el<HTMLInputElement>(fixture, '#admin-doctor-name');
    nameInput.value = 'Dra. Maria Lopez';
    nameInput.dispatchEvent(new Event('input'));
    const emailInput = el<HTMLInputElement>(fixture, '#admin-doctor-email');
    emailInput.value = 'maria@example.com';
    emailInput.dispatchEvent(new Event('input'));
    fillCreateNames(fixture);
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).toHaveBeenCalledWith(
      expect.objectContaining({
        displayName: 'Dra. Maria Lopez',
        email: 'maria@example.com',
        firstName: 'Maria',
        lastNamePaternal: 'Lopez',
        lastNameMaternal: 'Gomez',
      }),
    );
    expect(adminDoctorsService.getAll).toHaveBeenCalledTimes(2);
    // El doctor queda creado y se pasa directo al paso 2: elegir cómo mandarle el link.
    expect(el(fixture, 'app-admin-doctor-invite-panel')).toBeTruthy();
    expect(el(fixture, '.admin-doctors__form')).toBeFalsy();
    expect(adminDoctorsService.createInvite).not.toHaveBeenCalled();
  });

  it('surfaces a friendly message on a 409 (duplicate email) instead of a raw error', async () => {
    const { fixture, adminDoctorsService } = setup();
    adminDoctorsService.create.mockReturnValue(
      throwError(() => new HttpErrorResponse({ status: 409 })),
    );
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    const nameInput = el<HTMLInputElement>(fixture, '#admin-doctor-name');
    nameInput.value = 'Dra. Maria Lopez';
    nameInput.dispatchEvent(new Event('input'));
    const emailInput = el<HTMLInputElement>(fixture, '#admin-doctor-email');
    emailInput.value = 'maria@example.com';
    emailInput.dispatchEvent(new Event('input'));
    fillCreateNames(fixture);
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(el(fixture, '.admin-doctors__banner--error')?.textContent).toContain('Ya existe un usuario con ese email');
  });

  // CLI-76: nombre y apellidos separados.
  it('does not submit the create form when the first name or paternal last name are missing, even with public name and email filled', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    fillInput(fixture, '#admin-doctor-name', 'Dra. Maria Lopez');
    fillInput(fixture, '#admin-doctor-email', 'maria@example.com');
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).not.toHaveBeenCalled();
    const errors = allEls(fixture, '.admin-doctors__field-error').map((e) => e.textContent);
    expect(errors.some((t) => t?.includes('El nombre es obligatorio'))).toBe(true);
    expect(errors.some((t) => t?.includes('El apellido paterno es obligatorio'))).toBe(true);
  });

  it('rejects digits in the name parts', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    fillCreateNames(fixture);
    fillInput(fixture, '#admin-doctor-first-name', 'Maria2');
    fillInput(fixture, '#admin-doctor-name', 'Dra. Maria Lopez');
    fillInput(fixture, '#admin-doctor-email', 'maria@example.com');
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).not.toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__form')?.textContent).toContain('solo puede tener letras');
  });

  it('lets a doctor loaded before CLI-76 (no first/last name) be edited without filling them in', async () => {
    const { fixture, adminDoctorsService } = setup();
    adminDoctorsService.getById.mockReturnValue(
      of({ ...DOCTOR_DETAIL, firstName: null, lastNamePaternal: null, lastNameMaternal: null }),
    );
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn:not(.admin-doctors__btn--outline):not(.admin-doctors__btn--ghost)').click();
    await settle(fixture);
    await settle(fixture);

    expect(el<HTMLInputElement>(fixture, '#admin-doctor-first-name').value).toBe('');

    submitForm(fixture);
    await settle(fixture);
    await settle(fixture);

    expect(adminDoctorsService.update).toHaveBeenCalledWith(
      'doctor-1',
      expect.objectContaining({ firstName: undefined, lastNamePaternal: undefined }),
    );
  });

  // CLI-78: alcanza con un contacto (email o teléfono).
  it('does not submit when neither an email nor a phone were loaded, and asks for at least one contact', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    fillCreateNames(fixture);
    fillInput(fixture, '#admin-doctor-name', 'Dra. Maria Lopez');
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).not.toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__field-error--contact')?.textContent).toContain('al menos un contacto');
  });

  it('creates a doctor with only a phone (no email) and sends email as undefined', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    fillCreateNames(fixture);
    fillInput(fixture, '#admin-doctor-name', 'Dra. Maria Lopez');
    fixture.debugElement
      .query(By.directive(PhoneInputComponent))
      .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).toHaveBeenCalledWith(
      expect.objectContaining({ phone: '+59170011122', email: undefined }),
    );
  });

  it('rejects a malformed email even when a phone is present', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
    await settle(fixture);
    fillCreateNames(fixture);
    fillInput(fixture, '#admin-doctor-name', 'Dra. Maria Lopez');
    fillInput(fixture, '#admin-doctor-email', 'no-es-un-email');
    fixture.debugElement
      .query(By.directive(PhoneInputComponent))
      .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
    await settle(fixture);

    submitForm(fixture);
    await settle(fixture);

    expect(adminDoctorsService.create).not.toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__form')?.textContent).toContain('El email no es válido');
  });

  describe('public name suggestion', () => {
    it('fills the public name as "Dr./Dra. nombre apellido" while the admin has not edited it', async () => {
      const { fixture } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
      await settle(fixture);
      fillInput(fixture, '#admin-doctor-first-name', 'marylu');
      fillInput(fixture, '#admin-doctor-last-name-paternal', 'ALIAGA');
      await settle(fixture);

      expect(el<HTMLInputElement>(fixture, '#admin-doctor-name').value).toBe('Dr./Dra. Marylu Aliaga');
    });

    it('does not save while the public name still says "Dr./Dra." (CLI-254)', async () => {
      const { fixture, adminDoctorsService } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
      await settle(fixture);
      fillCreateNames(fixture);
      fillInput(fixture, '#admin-doctor-name', 'Dr./Dra. Maria Lopez');
      fillInput(fixture, '#admin-doctor-email', 'maria@example.com');
      await settle(fixture);

      submitForm(fixture);
      await settle(fixture);

      expect(adminDoctorsService.create).not.toHaveBeenCalled();
      expect(el(fixture, '.admin-doctors__form')?.textContent).toContain('Elige "Dr." o "Dra." para el nombre público.');
    });

    it('stops suggesting once the admin edits the public name by hand', async () => {
      const { fixture } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
      await settle(fixture);
      fillInput(fixture, '#admin-doctor-first-name', 'Marylu');
      fillInput(fixture, '#admin-doctor-name', 'Dra. Marylu');
      fillInput(fixture, '#admin-doctor-last-name-paternal', 'Aliaga');
      await settle(fixture);

      expect(el<HTMLInputElement>(fixture, '#admin-doctor-name').value).toBe('Dra. Marylu');
    });

    it('never rewrites the public name of an existing doctor when opening the edit form', async () => {
      const { fixture } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn:not(.admin-doctors__btn--outline):not(.admin-doctors__btn--ghost)').click();
      await settle(fixture);
      await settle(fixture);
      fillInput(fixture, '#admin-doctor-first-name', 'Otro');
      await settle(fixture);

      expect(el<HTMLInputElement>(fixture, '#admin-doctor-name').value).toBe('Juan Perez');
    });
  });

  describe('registration status and invitations', () => {
    const PENDING = { ...DOCTOR_SUMMARY, id: 'doctor-pending', displayName: 'Dra. Pendiente', registrationStatus: 'pending' as const };

    it('shows "Pendiente de registro" for a doctor that has not redeemed the invitation, even though is_bookable is false', async () => {
      const { fixture } = setup([{ ...PENDING, isBookable: false }]);
      await settle(fixture);

      const badge = el(fixture, '.admin-doctors__badge');
      expect(badge?.textContent).toContain('Pendiente de registro');
      expect(badge?.textContent).not.toContain('Dado de baja');
    });

    it('offers "Enviar invitación" only for pending doctors', async () => {
      const { fixture } = setup([{ ...PENDING, isBookable: false }, DOCTOR_SUMMARY]);
      await settle(fixture);

      const invites = allEls(fixture, '.admin-doctors__btn--invite');
      expect(invites).toHaveLength(1);
      expect(invites[0]?.closest('tr')?.textContent).toContain('Dra. Pendiente');
    });

    it('does not offer "Enviar invitación" for a deactivated pending doctor', async () => {
      const { fixture } = setup([{ ...PENDING, isBookable: false, isActive: false }]);
      await settle(fixture);

      expect(el(fixture, '.admin-doctors__btn--invite')).toBeFalsy();
      expect(el(fixture, '.admin-doctors__badge')?.textContent).toContain('Dado de baja');
    });

    it('opens the invitation panel from the list and, after sending, goes back to the list with a confirmation', async () => {
      const { fixture, adminDoctorsService } = setup([{ ...PENDING, isBookable: false }]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__btn--invite').click();
      await settle(fixture);
      expect(el(fixture, 'app-admin-doctor-invite-panel')).toBeTruthy();

      el<HTMLButtonElement>(fixture, '.invite-panel__btn--email').click();
      await settle(fixture);
      await settle(fixture);

      expect(adminDoctorsService.createInvite).toHaveBeenCalledWith('doctor-pending', 'email');
      expect(el(fixture, 'app-admin-doctor-invite-panel')).toBeFalsy();
      expect(el(fixture, '.admin-doctors__table')).toBeTruthy();
      expect(el(fixture, '.admin-doctors__banner--success')?.textContent).toContain('Invitación enviada por email');
    });

    it('closing the panel without sending leaves the doctor pending in the list', async () => {
      const { fixture, adminDoctorsService } = setup([{ ...PENDING, isBookable: false }]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__btn--invite').click();
      await settle(fixture);
      el<HTMLButtonElement>(fixture, '.page-header__back').click();
      await settle(fixture);

      expect(adminDoctorsService.createInvite).not.toHaveBeenCalled();
      expect(el(fixture, 'app-admin-doctor-invite-panel')).toBeFalsy();
      expect(el(fixture, '.admin-doctors__badge')?.textContent).toContain('Pendiente de registro');
    });

    it('"Editar datos de contacto" from the panel opens the edit form of that doctor', async () => {
      const { fixture, adminDoctorsService } = setup([{ ...PENDING, phone: null, isBookable: false }]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__btn--invite').click();
      await settle(fixture);
      el<HTMLButtonElement>(fixture, '.invite-panel__link').click();
      await settle(fixture);
      await settle(fixture);

      expect(adminDoctorsService.getById).toHaveBeenCalledWith('doctor-pending');
      expect(el(fixture, '.admin-doctors__form')).toBeTruthy();
      expect(el(fixture, 'app-admin-doctor-invite-panel')).toBeFalsy();
    });
  });

  describe('deactivated doctors (CLI-198)', () => {
    const DEACTIVATED: AdminDoctorSummary = { ...DOCTOR_SUMMARY, isActive: false, isBookable: false };

    it('a deactivated doctor can no longer be edited, but its agenda and patients can still be viewed', async () => {
      const { fixture } = setup([DEACTIVATED]);
      await settle(fixture);

      const actions = el(fixture, '.admin-doctors__cell--actions')!.textContent;
      expect(actions).not.toContain('Editar');
      expect(actions).not.toContain('Dar de baja');
      expect(actions).toContain('Ver agenda y pacientes');
    });

    it('does not open the edit form if the doctor was deactivated meanwhile', async () => {
      const { fixture, adminDoctorsService } = setup();
      adminDoctorsService.getById.mockReturnValue(of({ ...DOCTOR_DETAIL, isActive: false, isBookable: false }));
      await settle(fixture);

      allEls<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn')
        .find((b) => b.textContent?.includes('Editar'))!
        .click();
      await settle(fixture);

      expect(el(fixture, '.admin-doctors__form')).toBeFalsy();
      expect(el(fixture, '.admin-doctors__banner--error')?.textContent).toContain(
        'El doctor está dado de baja y ya no se puede editar.',
      );
    });

    it('shows the deactivated message when the API rejects the edit with 409', async () => {
      const { fixture, adminDoctorsService } = setup();
      adminDoctorsService.update.mockReturnValue(
        throwError(
          () => new HttpErrorResponse({ status: 409, error: { message: 'El doctor está dado de baja' } }),
        ),
      );
      await settle(fixture);

      allEls<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn')
        .find((b) => b.textContent?.includes('Editar'))!
        .click();
      await settle(fixture);
      submitForm(fixture);
      await settle(fixture);

      expect(el(fixture, '.admin-doctors__banner--error')?.textContent).toContain(
        'El doctor está dado de baja y ya no se puede editar.',
      );
    });
  });

  describe('volver a habilitar (CLI-201)', () => {
    const DEACTIVATED: AdminDoctorSummary = { ...DOCTOR_SUMMARY, isActive: false, isBookable: false };

    function reactivateButton(fixture: ReturnType<typeof setup>['fixture']): HTMLButtonElement | undefined {
      return allEls<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn').find((b) =>
        b.textContent?.includes('Volver a habilitar'),
      );
    }

    it('solo un doctor dado de baja ofrece "Volver a habilitar"', async () => {
      const { fixture } = setup([DOCTOR_SUMMARY]);
      await settle(fixture);
      expect(reactivateButton(fixture)).toBeUndefined();

      TestBed.resetTestingModule();
      const second = setup([DEACTIVATED]);
      await settle(second.fixture);
      expect(reactivateButton(second.fixture)).toBeTruthy();
    });

    it('pide confirmación, habilita, recarga la lista y avisa', async () => {
      const { fixture, adminDoctorsService } = setup([DEACTIVATED]);
      await settle(fixture);

      reactivateButton(fixture)!.click();
      await settle(fixture);
      expect(adminDoctorsService.reactivate).not.toHaveBeenCalled();
      expect(el(fixture, '.admin-doctors__confirm')?.textContent).toContain('¿Volver a habilitar?');

      adminDoctorsService.getAll.mockReturnValue(of([DOCTOR_SUMMARY]));
      allEls<HTMLButtonElement>(fixture, '.admin-doctors__btn')
        .find((b) => b.textContent?.includes('Sí, habilitar'))!
        .click();
      // Habilitar y recargar la lista son dos pedidos encadenados.
      await settle(fixture);
      await settle(fixture);

      expect(adminDoctorsService.reactivate).toHaveBeenCalledWith('doctor-1');
      expect(adminDoctorsService.getAll).toHaveBeenCalledTimes(2);
      expect(el(fixture, '.admin-doctors__banner--success')?.textContent).toContain('Doctor habilitado de nuevo.');
      expect(el(fixture, '.admin-doctors__cell--actions')?.textContent).toContain('Editar');
    });

    it('cancelar no habilita', async () => {
      const { fixture, adminDoctorsService } = setup([DEACTIVATED]);
      await settle(fixture);

      reactivateButton(fixture)!.click();
      await settle(fixture);
      allEls<HTMLButtonElement>(fixture, '.admin-doctors__btn')
        .find((b) => b.textContent?.includes('Cancelar'))!
        .click();
      await settle(fixture);

      expect(adminDoctorsService.reactivate).not.toHaveBeenCalled();
      expect(reactivateButton(fixture)).toBeTruthy();
    });

    it('si falla, lo dice', async () => {
      const { fixture, adminDoctorsService } = setup([DEACTIVATED]);
      adminDoctorsService.reactivate.mockReturnValue(throwError(() => new Error('boom')));
      await settle(fixture);

      reactivateButton(fixture)!.click();
      await settle(fixture);
      allEls<HTMLButtonElement>(fixture, '.admin-doctors__btn')
        .find((b) => b.textContent?.includes('Sí, habilitar'))!
        .click();
      await settle(fixture);

      expect(el(fixture, '.admin-doctors__banner--error')?.textContent).toContain(
        'No se pudo volver a habilitar al doctor.',
      );
    });
  });

  it('deactivating a doctor requires a two-step confirmation before calling the service', async () => {
    const { fixture, adminDoctorsService } = setup();
    await settle(fixture);

    el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--ghost').click();
    await settle(fixture);

    expect(adminDoctorsService.deactivate).not.toHaveBeenCalled();
    expect(el(fixture, '.admin-doctors__confirm')).toBeTruthy();

    el<HTMLButtonElement>(fixture, '.admin-doctors__btn--danger').click();
    await settle(fixture);

    expect(adminDoctorsService.deactivate).toHaveBeenCalledWith('doctor-1');
  });

  // CLI-64: vista de solo lectura de agenda/pacientes de cualquier doctor.
  describe('doctor detail view', () => {
    it('the header only offers "Nuevo doctor": the agenda is opened from each doctor row (CLI-198)', async () => {
      const { fixture } = setup();
      await settle(fixture);

      const headerButtons = allEls<HTMLButtonElement>(fixture, '.admin-doctors__header-actions button');
      expect(headerButtons).toHaveLength(1);
      expect(headerButtons[0].textContent).toContain('Nuevo doctor');
      expect(el(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline')?.textContent).toContain(
        'Ver agenda y pacientes',
      );
    });

    it('opening the detail from a doctor row preselects that doctor and shows the read-only agenda', async () => {
      const { fixture, appointmentsService } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();
      await settle(fixture);

      expect(el(fixture, 'app-doctor-agenda')).toBeTruthy();
      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ doctorId: 'doctor-1' }),
      );
    });

    it('switching to the "Pacientes" tab loads that doctor patients, read-only and without the "Los míos" toggle', async () => {
      const { fixture, patientsService } = setup([DOCTOR_SUMMARY], [PICKER_DOCTOR], [PATIENT_WITH_USER]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();
      await settle(fixture);
      allEls<HTMLButtonElement>(fixture, '.admin-doctors__tab')
        .find((t) => t.textContent?.includes('Pacientes'))!
        .click();
      await settle(fixture);

      expect(patientsService.getAll).toHaveBeenCalledWith('doctor-1');
      expect(el(fixture, 'app-patients-list')).toBeTruthy();
      expect(el(fixture, '.patients-list__owner-toggle')).toBeFalsy();
      expect(el(fixture, '.patients-list__cell--actions')).toBeFalsy();
    });

    it('"Todos los doctores" shows the common agenda of every doctor (CLI-110)', async () => {
      const { fixture, appointmentsService } = setup([DOCTOR_SUMMARY], [PICKER_DOCTOR]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();
      await settle(fixture);
      allEls<HTMLButtonElement>(fixture, '.admin-doctors__tab')
        .find((t) => t.textContent?.includes('Todos los doctores'))!
        .click();
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(expect.objectContaining({ scope: 'all' }));
      expect(el(fixture, '#admin-detail-doctor')).toBeFalsy();
    });

    it('el título dice de quién es la agenda, y el selector cambia de doctor (también a uno pendiente)', async () => {
      const PENDING: AdminDoctorSummary = {
        ...DOCTOR_SUMMARY,
        id: 'doctor-2',
        displayName: 'Dra. Otra',
        registrationStatus: 'pending',
      };
      const { fixture, appointmentsService } = setup([DOCTOR_SUMMARY, PENDING]);
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();
      await settle(fixture);
      expect(el(fixture, '.admin-doctors__detail h1')?.textContent).toContain(`Agenda y pacientes de ${DOCTOR_SUMMARY.displayName}`);
      // Ya no es el selector de la reserva ("¿Con quién quieres reservar?").
      expect(el(fixture, 'app-doctor-picker')).toBeFalsy();

      const select = el<HTMLSelectElement>(fixture, '#admin-detail-doctor');
      expect([...select.options].map((o) => o.textContent?.trim())).toEqual([
        DOCTOR_SUMMARY.displayName,
        'Dra. Otra (pendiente de registro)',
      ]);
      select.value = 'doctor-2';
      select.dispatchEvent(new Event('change'));
      await settle(fixture);

      expect(appointmentsService.getAgenda).toHaveBeenCalledWith(
        expect.objectContaining({ doctorId: 'doctor-2' }),
      );
    });

    it('cada pantalla queda en la URL: abrir suma una entrada y "Volver" regresa', async () => {
      const { fixture } = setup();
      await settle(fixture);
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();

      expect(navigate).toHaveBeenCalledWith([], {
        queryParams: { vista: 'agenda', doctor: DOCTOR_SUMMARY.id },
        replaceUrl: false,
      });
    });

    it('con ?vista=editar en la URL (recarga) abre la edición de ese doctor', async () => {
      const { fixture, adminDoctorsService } = setup();
      fixture.componentRef.setInput('vista', 'editar');
      fixture.componentRef.setInput('doctor', DOCTOR_SUMMARY.id);
      await settle(fixture);

      expect(adminDoctorsService.getById).toHaveBeenCalledTimes(1);
      expect(el(fixture, '.admin-doctors__form')).toBeTruthy();
    });

    it('"Volver" returns to the doctors list', async () => {
      const { fixture } = setup();
      await settle(fixture);

      el<HTMLButtonElement>(fixture, '.admin-doctors__cell--actions .admin-doctors__btn--outline').click();
      await settle(fixture);
      expect(el(fixture, '.admin-doctors__detail')).toBeTruthy();

      el<HTMLButtonElement>(fixture, '.admin-doctors__detail .page-header__back').click();
      await settle(fixture);

      expect(el(fixture, '.admin-doctors__table')).toBeTruthy();
    });
  });

  describe('formulario del doctor', () => {
    async function openEditForm() {
      const context = setup();
      await settle(context.fixture);
      allEls<HTMLButtonElement>(context.fixture, '.admin-doctors__cell--actions button')
        .find((b) => b.textContent?.includes('Editar'))!
        .click();
      await settle(context.fixture);
      return context;
    }

    it('"Dr." o "Dra." arman el nombre público con un toque', async () => {
      const { fixture } = setup();
      await settle(fixture);
      el<HTMLButtonElement>(fixture, '.admin-doctors__header-actions .admin-doctors__btn--primary').click();
      await settle(fixture);
      fillInput(fixture, '#admin-doctor-first-name', 'marylu');
      fillInput(fixture, '#admin-doctor-last-name-paternal', 'aliaga');
      await settle(fixture);

      allEls<HTMLButtonElement>(fixture, '.admin-doctors__title-chip')[1].click();
      await settle(fixture);

      expect(el<HTMLInputElement>(fixture, '#admin-doctor-name').value).toBe('Dra. Marylu Aliaga');
      expect(allEls<HTMLButtonElement>(fixture, '.admin-doctors__title-chip').map((b) => b.getAttribute('aria-pressed'))).toEqual([
        'false',
        'true',
      ]);
    });

    it('al editar se puede sacar al doctor de la reserva web, y se guarda', async () => {
      const { fixture, adminDoctorsService } = await openEditForm();

      const toggle = el<HTMLInputElement>(fixture, '.admin-doctors__switch input');
      expect(toggle.checked).toBe(true);
      toggle.checked = false;
      toggle.dispatchEvent(new Event('change'));
      submitForm(fixture);
      await settle(fixture);

      expect(adminDoctorsService.update).toHaveBeenCalledWith(DOCTOR_SUMMARY.id, expect.objectContaining({ isBookable: false }));
    });

    it('sabe si hay cambios sin guardar, y "Volver" pregunta antes de perderlos', async () => {
      const { fixture } = await openEditForm();
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);

      el<HTMLFormElement>(fixture, '.admin-doctors__form').dispatchEvent(new Event('input'));
      expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);

      const confirm = vi.spyOn(globalThis, 'confirm').mockReturnValue(false);
      el<HTMLButtonElement>(fixture, '.admin-doctors__form-panel .page-header__back').click();
      await settle(fixture);
      expect(confirm).toHaveBeenCalled();
      expect(el(fixture, '.admin-doctors__form')).toBeTruthy();

      confirm.mockReturnValue(true);
      el<HTMLButtonElement>(fixture, '.admin-doctors__form-panel .page-header__back').click();
      await settle(fixture);
      expect(el(fixture, '.admin-doctors__table')).toBeTruthy();
      confirm.mockRestore();
    });
  });
});
