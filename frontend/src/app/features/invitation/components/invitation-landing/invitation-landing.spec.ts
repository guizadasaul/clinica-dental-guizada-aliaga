import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { By } from '@angular/platform-browser';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { provideTranslateService } from '@ngx-translate/core';
import { InvitationLandingComponent } from './invitation-landing';
import { PatientInvitesService } from '../../../patient-invites/services/patient-invites.service';
import { AuthService, type InviteConflict } from '../../../../auth/application/auth.service';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import type { InviteStatusResponse } from '../../../patient-invites/models/invite.model';

const PASSWORD = 'Contrasena-segura-1';

interface SetupOptions {
  token?: string | null;
  status?: InviteStatusResponse;
  statusError?: boolean;
  conflict?: InviteConflict;
}

async function setup({
  token = 'tok-1',
  status = { valid: true, kind: 'doctor' },
  statusError = false,
  conflict,
}: SetupOptions = {}) {
  const invites = {
    checkStatus: vi
      .fn()
      .mockReturnValue(
        statusError ? throwError(() => new HttpErrorResponse({ status: 500 })) : of(status),
      ),
  };
  const auth = {
    inviteConflict: signal<InviteConflict | null>(conflict ?? null),
    loginWithGoogle: vi.fn().mockResolvedValue(undefined),
    registerWithEmail: vi.fn().mockResolvedValue(undefined),
    resendEmailConfirmation: vi.fn().mockResolvedValue(undefined),
    registerWithPhone: vi.fn().mockResolvedValue(undefined),
    loginWithPhone: vi.fn().mockResolvedValue(undefined),
    waitForSync: vi.fn().mockResolvedValue(undefined),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([
        { path: 'registro/:token', component: InvitationLandingComponent },
        { path: 'registro', component: InvitationLandingComponent },
      ]),
      provideTranslateService({ defaultLanguage: 'es' }),
      { provide: PatientInvitesService, useValue: invites },
      { provide: AuthService, useValue: auth },
    ],
  });
  const harness = await RouterTestingHarness.create();
  await harness.navigateByUrl(
    token ? `/registro/${token}` : '/registro',
    InvitationLandingComponent,
  );
  await harness.fixture.whenStable();
  harness.detectChanges();
  const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
  return { harness, invites, auth, navigate };
}

type Harness = Awaited<ReturnType<typeof setup>>['harness'];

function text(harness: Harness): string {
  return (harness.routeNativeElement as HTMLElement).textContent ?? '';
}

function el<T extends Element>(harness: Harness, selector: string): T {
  return (harness.routeNativeElement as HTMLElement).querySelector(selector) as T;
}

function fill(harness: Harness, selector: string, value: string): void {
  const input = el<HTMLInputElement>(harness, selector);
  input.value = value;
  input.dispatchEvent(new Event('input'));
}

/** El alta y el login son varias promesas encadenadas: deja correr la cola. */
async function flushPromises(harness: Harness): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await settle(harness);
}

async function settle(harness: Harness): Promise<void> {
  harness.detectChanges();
  await harness.fixture.whenStable();
  harness.detectChanges();
}

describe('InvitationLandingComponent', () => {
  afterEach(() => localStorage.clear());

  describe('copy by invitation kind (CLI-79)', () => {
    it('shows the team copy for a valid doctor invitation', async () => {
      const { harness, invites } = await setup({ status: { valid: true, kind: 'doctor' } });

      expect(invites.checkStatus).toHaveBeenCalledWith('tok-1');
      expect(text(harness)).toContain('Crea tu acceso al equipo');
      expect(text(harness)).toContain('tu panel, tu agenda y las fichas de tus pacientes');
      expect(text(harness)).not.toContain('ver tus citas');
    });

    it('keeps the patient copy for a valid patient invitation', async () => {
      const { harness } = await setup({ status: { valid: true, kind: 'patient' } });

      expect(text(harness)).toContain('Completa tu registro');
      expect(text(harness)).toContain('ver tus citas, tu historial y tus pagos');
      expect(text(harness)).not.toContain('Crea tu acceso al equipo');
    });

    it('treats a response without kind (older backend) as a patient invitation', async () => {
      const { harness } = await setup({ status: { valid: true } });

      expect(text(harness)).toContain('Completa tu registro');
    });

    it('un link vencido ofrece pedir otro por WhatsApp o iniciar sesión', async () => {
      const { harness } = await setup({ status: { valid: false, kind: 'patient' } });

      expect(text(harness)).toContain('Este enlace ya no funciona');
      const ask = el<HTMLAnchorElement>(harness, '.invalid-action');
      expect(ask.textContent).toContain('Pedir un enlace nuevo');
      expect(decodeURIComponent(ask.href)).toContain('Mi enlace para completar mi registro');
      expect(el<HTMLAnchorElement>(harness, '.login-card__meta a').getAttribute('href')).toBe(
        '/auth/login',
      );
    });
  });

  describe('link checks', () => {
    it('never calls the backend when the URL has no token', async () => {
      const { harness, invites } = await setup({ token: null });

      expect(invites.checkStatus).not.toHaveBeenCalled();
      expect(text(harness)).toContain('Este enlace ya no funciona');
    });

    it('sin conexión no da el link por malo: deja reintentar', async () => {
      const { harness, invites } = await setup({ statusError: true });
      expect(text(harness)).toContain('No pudimos abrir tu registro');
      expect(text(harness)).not.toContain('ya no funciona');

      invites.checkStatus.mockReturnValue(of({ valid: true, kind: 'patient' }));
      el<HTMLButtonElement>(harness, '.auth-form__submit').click();
      await settle(harness);

      expect(text(harness)).toContain('Completa tu registro');
    });

    it('volvió de Google con la cuenta de otra persona: lo dice y el link sigue sirviendo', async () => {
      const { harness, auth } = await setup({
        conflict: { token: 'tok-1', message: 'Esa cuenta ya es de otra persona de la clínica.' },
      });

      expect(el(harness, '[role="alert"]').textContent).toContain('ya es de otra persona');
      expect(el(harness, '.google-btn')).not.toBeNull();
      expect(auth.inviteConflict()).toBeNull();
    });

    it('el aviso de otro link no aparece en este', async () => {
      const { harness } = await setup({ conflict: { token: 'otro', message: 'De otra persona' } });

      expect(text(harness)).not.toContain('De otra persona');
    });
  });

  // Los tres caminos de registro de un doctor invitado (CLI-79). El aterrizaje
  // en el dashboard por rol lo resuelve patientProfileGuard (deja pasar a
  // odontologist/admin) y DashboardPage (elige el menú por rol).
  describe('registration paths for an invited doctor', () => {
    it('Google: remembers the token before leaving for the provider', async () => {
      const { harness, auth } = await setup();

      el<HTMLButtonElement>(harness, '.google-btn').click();
      await settle(harness);

      expect(localStorage.getItem('pendingInviteToken')).toBe('tok-1');
      expect(auth.loginWithGoogle).toHaveBeenCalledWith('tok-1');
    });

    async function submitEmail(harness: Harness): Promise<void> {
      fill(harness, '#invite-email', 'Marylu@Example.com ');
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', PASSWORD);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await flushPromises(harness);
    }

    // CLI-242: la cuenta la crea el backend y canjea la invitación en el acto.
    it('email + password: creates the account in the backend with the invite and asks to confirm the email', async () => {
      const { harness, auth } = await setup();

      await submitEmail(harness);

      expect(auth.registerWithEmail).toHaveBeenCalledWith('marylu@example.com', PASSWORD, 'tok-1');
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
      expect(text(harness)).toContain('Revisa tu correo');
      expect(text(harness)).toContain('cualquier celular o computadora');
    });

    it('"Reenviar el correo" asks the backend to resend the confirmation once', async () => {
      const { harness, auth } = await setup();
      await submitEmail(harness);

      el<HTMLButtonElement>(harness, '.register-resend').click();
      await flushPromises(harness);

      expect(auth.resendEmailConfirmation).toHaveBeenCalledWith('marylu@example.com');
      expect(text(harness)).toContain('Te lo enviamos de nuevo.');
      expect(el<HTMLButtonElement>(harness, '.register-resend').disabled).toBe(true);
    });

    it.each([
      [409, { message: 'Ese correo ya tiene una cuenta. Inicia sesión o recupera tu contraseña.' }, 'Ese correo ya tiene una cuenta'],
      [403, null, 'Este enlace de registro venció o ya se usó'],
      [429, null, 'Hiciste demasiados intentos'],
      [503, null, 'No pudimos crear la cuenta en este momento'],
    ])('explains a %i from the backend and stays on the form', async (status, error, message) => {
      const { harness, auth } = await setup();
      auth.registerWithEmail.mockRejectedValue(new HttpErrorResponse({ status, error }));

      await submitEmail(harness);

      expect(text(harness)).toContain(message);
      expect(text(harness)).not.toContain('Revisa tu correo');
    });

    it('phone + password: creates the account, waits for the sync and lands on the dashboard', async () => {
      const { harness, auth, navigate } = await setup();

      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);
      harness.fixture.debugElement
        .query(By.directive(PhoneInputComponent))
        .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', PASSWORD);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await flushPromises(harness);

      expect(auth.registerWithPhone).toHaveBeenCalledWith('+59170011122', PASSWORD, 'tok-1');
      expect(auth.loginWithPhone).toHaveBeenCalledWith('+59170011122', PASSWORD);
      expect(auth.waitForSync).toHaveBeenCalled();
      expect(navigate).toHaveBeenCalledWith('/dashboard');
    });

    it('does not create the account when the passwords do not match', async () => {
      const { harness, auth } = await setup();

      fill(harness, '#invite-email', 'marylu@example.com');
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', `${PASSWORD}-otra`);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await settle(harness);

      expect(auth.registerWithEmail).not.toHaveBeenCalled();
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
    });

    // CLI-144: el teléfono de la ficha es el oficial.
    it('shows which number to use when the ficha has a phone', async () => {
      const { harness } = await setup({
        status: { valid: true, kind: 'patient', phoneHint: '665' },
      });

      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);

      expect(text(harness)).toContain('terminado en 665');
    });

    it('shows no phone hint when the ficha has no phone', async () => {
      const { harness } = await setup({ status: { valid: true, kind: 'patient' } });

      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);

      expect(harness.fixture.nativeElement.querySelector('.field-hint strong')).toBeNull();
    });

    it('shows the backend message when the phone is not the one in the ficha (422)', async () => {
      const { harness, auth } = await setup({
        status: { valid: true, kind: 'patient', phoneHint: '665' },
      });
      auth.registerWithPhone.mockRejectedValue(
        new HttpErrorResponse({
          status: 422,
          error: {
            message: 'Regístrate con el número que diste en la clínica (terminado en 665).',
          },
        }),
      );

      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);
      harness.fixture.debugElement
        .query(By.directive(PhoneInputComponent))
        .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', PASSWORD);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await settle(harness);

      expect(text(harness)).toContain(
        'Regístrate con el número que diste en la clínica (terminado en 665).',
      );
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
    });

    it('falls back to a generic message on a 422 without a message', async () => {
      const { harness, auth } = await setup({ status: { valid: true, kind: 'patient' } });
      auth.registerWithPhone.mockRejectedValue(new HttpErrorResponse({ status: 422 }));

      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);
      harness.fixture.debugElement
        .query(By.directive(PhoneInputComponent))
        .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', PASSWORD);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await settle(harness);

      expect(text(harness)).toContain('Ya tienes una cuenta');
    });

    async function submitPhone(harness: Harness): Promise<void> {
      el<HTMLButtonElement>(harness, '.channel-toggle__btn:nth-child(2)').click();
      await settle(harness);
      harness.fixture.debugElement
        .query(By.directive(PhoneInputComponent))
        .componentInstance.changed.emit({ e164: '+59170011122', valid: true });
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', PASSWORD);
      await settle(harness);
      el<HTMLFormElement>(harness, '.auth-form').dispatchEvent(new Event('submit'));
      await flushPromises(harness);
    }

    // La API crea la cuenta y la une a la ficha en un solo paso: ya no queda
    // ninguna invitación por canjear en el navegador.
    it('a 409 shows what the backend says to do and does not try to log in', async () => {
      const { harness, auth, navigate } = await setup();
      auth.registerWithPhone.mockRejectedValue(
        new HttpErrorResponse({ status: 409, error: { message: 'Ya creaste tu cuenta. Inicia sesión.' } }),
      );

      await submitPhone(harness);

      expect(text(harness)).toContain('Ya creaste tu cuenta. Inicia sesión.');
      expect(auth.loginWithPhone).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
    });

    it('says the account exists when it was created but the login failed', async () => {
      const { harness, auth, navigate } = await setup();
      auth.loginWithPhone.mockRejectedValue(new Error('red'));

      await submitPhone(harness);

      expect(text(harness)).toContain('Tu cuenta se creó, pero no pudimos iniciar sesión');
      expect(navigate).not.toHaveBeenCalled();
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
    });

    it('avisa que las contraseñas no son iguales al terminar de repetirla', async () => {
      const { harness } = await setup();
      fill(harness, '#invite-password', PASSWORD);
      fill(harness, '#invite-confirm-password', 'otra');
      await settle(harness);
      expect(el(harness, '#invite-confirm-err')).toBeNull();

      el(harness, '#invite-confirm-password').dispatchEvent(new Event('blur'));
      await settle(harness);

      expect(el(harness, '#invite-confirm-err').textContent).toContain('no son iguales');
    });

    it('si Google no abre, avisa y olvida la invitación pendiente', async () => {
      const { harness, auth } = await setup();
      auth.loginWithGoogle.mockRejectedValue(new Error('red'));

      el<HTMLButtonElement>(harness, '.google-btn').click();
      await settle(harness);

      expect(text(harness)).toContain('No se pudo conectar con Google');
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
    });

    it.each([
      [400, 'Revisa el número de teléfono.'],
      [403, 'Este enlace de registro venció o ya se usó'],
      [429, 'Hiciste demasiados intentos'],
      [503, 'No pudimos crear la cuenta en este momento'],
    ])('explains a %i from the backend and forgets the token', async (status, message) => {
      const { harness, auth } = await setup();
      auth.registerWithPhone.mockRejectedValue(new HttpErrorResponse({ status }));

      await submitPhone(harness);

      expect(text(harness)).toContain(message);
      expect(auth.loginWithPhone).not.toHaveBeenCalled();
      expect(localStorage.getItem('pendingInviteToken')).toBeNull();
    });
  });
});
