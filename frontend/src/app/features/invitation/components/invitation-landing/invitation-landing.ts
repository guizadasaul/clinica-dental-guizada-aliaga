import { Component, ChangeDetectionStrategy, computed, signal, inject, OnInit } from '@angular/core';
import { RouterLink, Router, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AuthService, PENDING_INVITE_KEY } from '../../../../auth/application/auth.service';
import { PatientInvitesService } from '../../../patient-invites/services/patient-invites.service';
import type { InviteKind } from '../../../patient-invites/models/invite.model';
import { GoogleButtonComponent } from '../../../../shared/ui/google-button/google-button';
import { PhoneInputComponent } from '../../../../shared/ui/phone-input/phone-input';
import { WhatsappIconComponent } from '../../../../shared/ui/whatsapp-icon/whatsapp-icon';
import { apiMessage } from '../../../../shared/utils/api-message.util';
import { clinicWhatsappHref } from '../../../../shared/utils/contact-links.util';
import { isValidEmail, normalizeEmail } from '../../../../shared/validation/email.validator';
import { passwordsMatch, validatePassword } from '../../../../shared/validation/password.validator';

type RegisterMode = 'email' | 'phone';

/**
 * - `invalid`: el link venció o ya se usó.
 * - `unverified`: no se pudo preguntar (sin señal): el link puede estar bien.
 */
type PageState = 'loading' | 'open' | 'registered' | 'invalid' | 'unverified';

interface InviteCopy {
  title: string;
  subtitle: string;
}

// El doctor invitado recibe el link del administrador, no de otro doctor
// (CLI-79). Un token que no existe no dice a quién iba dirigido: cae en el
// copy de paciente, igual que antes de esta issue.
const INVITE_COPY: Record<InviteKind, InviteCopy> = {
  patient: {
    title: 'Completa tu registro',
    subtitle:
      'Crea tu cuenta para ver tus citas, tu historial y tus pagos. Solo toma un minuto.',
  },
  doctor: {
    title: 'Crea tu acceso al equipo',
    subtitle: 'Con tu cuenta entras a tu panel, tu agenda y las fichas de tus pacientes.',
  },
};

/** Lo que la persona le escribe a la clínica cuando su link ya no sirve. */
const NEW_LINK_MESSAGE =
  'Hola. Mi enlace para completar mi registro ya no funciona. ¿Me envían uno nuevo, por favor? Mi nombre es ';

/** Qué decir ante cada error del alta. La API explica los que tienen salida (409 y 422). */
function registrationError(err: unknown, invalidData: string): string {
  if (!(err instanceof HttpErrorResponse)) {
    return err instanceof Error ? err.message : 'No se pudo crear la cuenta.';
  }
  switch (err.status) {
    case 400:
      return invalidData;
    case 403:
      return 'Este enlace de registro venció o ya se usó. Pídele a la clínica uno nuevo.';
    case 409:
    case 422:
      return apiMessage(err) ?? 'Ya tienes una cuenta. Inicia sesión o recupera tu contraseña.';
    case 429:
      return 'Hiciste demasiados intentos. Espera un momento y vuelve a intentarlo.';
    default:
      return 'No pudimos crear la cuenta en este momento. Intenta de nuevo en unos minutos.';
  }
}

@Component({
  selector: 'app-invitation-landing',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterLink,
    FormsModule,
    GoogleButtonComponent,
    PhoneInputComponent,
    WhatsappIconComponent,
  ],
  templateUrl: './invitation-landing.html',
  styleUrl: './invitation-landing.scss',
})
export class InvitationLandingComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly patientInvitesService = inject(PatientInvitesService);
  private readonly authService = inject(AuthService);

  private token: string | null = null;

  protected readonly newLinkHref = clinicWhatsappHref(NEW_LINK_MESSAGE);

  protected readonly state = signal<PageState>('loading');
  protected readonly kind = signal<InviteKind>('patient');
  protected readonly phoneHint = signal<string | null>(null);
  protected readonly copy = computed(() => INVITE_COPY[this.kind()]);
  protected readonly errorMessage = signal<string | null>(null);
  protected readonly connecting = signal(false);

  protected readonly mode = signal<RegisterMode>('email');
  protected readonly email = signal('');
  protected readonly phoneE164 = signal('');
  protected readonly phoneValid = signal(false);
  protected readonly password = signal('');
  protected readonly confirmPassword = signal('');
  protected readonly passwordVisible = signal(false);
  protected readonly formLoading = signal(false);
  protected readonly resendState = signal<'idle' | 'sending' | 'sent' | 'error'>('idle');

  /** Ya terminó de repetirla: recién ahí se le dice si no coincide. */
  protected readonly confirmLeft = signal(false);
  protected readonly mismatch = computed(
    () =>
      this.confirmLeft() &&
      this.confirmPassword().length > 0 &&
      passwordsMatch(this.password(), this.confirmPassword()) !== null,
  );

  // Gatea el botón de submit en tiempo real — no reemplaza la revalidación
  // dentro de onSubmit, que es la que de verdad decide si se manda algo.
  protected readonly canSubmit = computed(() => {
    if (validatePassword(this.password()) !== null) return false;
    if (passwordsMatch(this.password(), this.confirmPassword()) !== null) return false;
    return this.mode() === 'email'
      ? isValidEmail(this.email())
      : this.phoneValid() && this.phoneE164().length > 0;
  });

  ngOnInit(): void {
    void this.checkInvite();
  }

  /** Valida el token del link antes de mostrar el registro. */
  protected async checkInvite(): Promise<void> {
    this.token = this.route.snapshot.paramMap.get('token');
    if (!this.token) {
      this.state.set('invalid');
      return;
    }
    this.state.set('loading');
    this.errorMessage.set(this.googleConflict(this.token));
    try {
      const result = await firstValueFrom(this.patientInvitesService.checkStatus(this.token));
      this.kind.set(result.kind ?? 'patient');
      this.phoneHint.set(result.phoneHint ?? null);
      this.state.set(result.valid ? 'open' : 'invalid');
    } catch {
      this.state.set('unverified');
    }
  }

  /** Volvió de Google con una cuenta que no puede usar: se dice por qué, una sola vez. */
  private googleConflict(token: string): string | null {
    const conflict = this.authService.inviteConflict();
    this.authService.inviteConflict.set(null);
    return conflict?.token === token ? conflict.message : null;
  }

  protected async onContinueWithGoogle(): Promise<void> {
    if (!this.token || this.connecting() || this.formLoading()) {
      return;
    }
    this.errorMessage.set(null);
    this.connecting.set(true);
    try {
      localStorage.setItem(PENDING_INVITE_KEY, this.token);
      await this.authService.loginWithGoogle(this.token);
      // En éxito el browser navega a Google; el callback maneja el resto.
    } catch {
      localStorage.removeItem(PENDING_INVITE_KEY);
      this.errorMessage.set('No se pudo conectar con Google. Intenta nuevamente.');
      this.connecting.set(false);
    }
  }

  protected setMode(mode: RegisterMode): void {
    if (this.mode() === mode) {
      return;
    }
    this.mode.set(mode);
    this.errorMessage.set(null);
  }

  protected onPhoneChanged(event: { e164: string; valid: boolean }): void {
    this.phoneE164.set(event.e164);
    this.phoneValid.set(event.valid);
  }

  protected togglePasswordVisibility(): void {
    this.passwordVisible.update((v) => !v);
  }

  protected async onSubmit(): Promise<void> {
    if (!this.token || this.formLoading()) {
      return;
    }

    const password = this.password();
    const passwordError = validatePassword(password);
    if (passwordError) {
      this.errorMessage.set(passwordError);
      return;
    }
    const matchError = passwordsMatch(password, this.confirmPassword());
    if (matchError) {
      this.errorMessage.set(matchError);
      return;
    }

    if (this.mode() === 'email') {
      const email = normalizeEmail(this.email());
      if (!isValidEmail(email)) {
        this.errorMessage.set('Ingresa un correo válido.');
        return;
      }
      this.email.set(email);
      await this.submitEmail(this.token, email, password);
      return;
    }

    if (!this.phoneValid() || !this.phoneE164()) {
      this.errorMessage.set('Ingresa un número de teléfono válido.');
      return;
    }
    await this.submitPhone(this.token, this.phoneE164(), password);
  }

  private async submitEmail(token: string, email: string, password: string): Promise<void> {
    this.errorMessage.set(null);
    this.formLoading.set(true);
    try {
      await this.authService.registerWithEmail(email, password, token);
      this.state.set('registered');
    } catch (err) {
      this.errorMessage.set(
        registrationError(
          err,
          'Revisa el correo y que la contraseña tenga entre 8 y 72 caracteres.',
        ),
      );
    } finally {
      this.formLoading.set(false);
    }
  }

  /** "Reenviar correo" en la pantalla de "Revisa tu correo" (CLI-242). */
  protected async resendConfirmation(): Promise<void> {
    if (this.resendState() === 'sending') return;
    this.resendState.set('sending');
    try {
      await this.authService.resendEmailConfirmation(this.email());
      this.resendState.set('sent');
    } catch {
      this.resendState.set('error');
    }
  }

  private async submitPhone(token: string, phoneE164: string, password: string): Promise<void> {
    this.errorMessage.set(null);
    this.formLoading.set(true);
    try {
      await this.authService.registerWithPhone(phoneE164, password, token);
      if (!(await this.enterWithPhone(phoneE164, password))) {
        this.errorMessage.set(
          'Tu cuenta se creó, pero no pudimos iniciar sesión. Entra desde "Iniciar sesión" con tu teléfono y contraseña.',
        );
      }
    } catch (err) {
      this.errorMessage.set(registrationError(err, 'Revisa el número de teléfono.'));
    } finally {
      this.formLoading.set(false);
    }
  }

  /** Inicia sesión y entra al portal; false si el login falla. */
  private async enterWithPhone(phoneE164: string, password: string): Promise<boolean> {
    try {
      await this.authService.loginWithPhone(phoneE164, password);
    } catch {
      return false;
    }
    // waitForSync, no authReady: authReady ya está resuelta desde que
    // arrancó la app (esta pantalla no es una carga fresca) — no sirve
    // para esperar el sync nuevo que recién disparó este login, y sin
    // esperarlo el guard de ficha puede leer currentUser().role todavía
    // en null y mandar a la landing aunque el link haya sido válido.
    await this.authService.waitForSync();
    await this.router.navigateByUrl('/dashboard');
    return true;
  }
}
